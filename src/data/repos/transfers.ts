import { supabase } from '../supabase'
import type {
  LedgerKind,
  TransferDraft,
  TransferGroup,
  TransferRepo,
  VisibilityScope,
} from './types'

/**
 * 轉帳（過數）repository（PROJECT.md §4.2.2「過數」、§7.3-1）。
 *
 * 核心規則：
 *   - 一筆轉帳 = 一個 transfer_groups ＋ 兩筆 transactions（轉出負、轉入正，
 *     同組相加為 0），兩筆都不計入收支統計（§7.3-1）。
 *   - 手續費是額外一筆 expense（不是轉帳腿），留在轉出錢包、備註含「轉帳手續費」。
 *   - currency 取各自錢包的幣別、fx_rate = 1、base_amount_minor 依契約用
 *     draft.amountMinor 的絕對值（轉帳預設同幣別）。
 *   - payer_user_id 一律目前登入者：transactions_insert_own 要求
 *     payer_user_id = auth.uid()，所以轉入腿也由操作者記帳。
 *   - visibility_scope：個人帳本為 'personal'（錢包是私人的、§4.2.8）；
 *     旅行帳本必須是 'couple'（§7.3-12 的觸發器會擋）。
 *   - 可見性／寫入權限由 RLS 決定（§6.10）。
 *
 * 失敗處理（重要限制）：
 *   步驟順序是「先 transfer_groups、再兩筆 transactions」，因此 group 建立後
 *   若 legs 寫入失敗，需要補償刪除 group。但 0006_money.sql 沒有提供
 *   transfer_groups 的 delete policy，客戶端硬刪會被 RLS 靜默擋掉（0 列）。
 *   這裡仍會嘗試刪除，並在錯誤訊息中明說清理是否成功；另外 listByRange 會
 *   濾掉「沒有完整兩腿」的 group，避免 UI 顯示幽靈轉帳。
 *   要真正原子化（DB transaction）或可補償刪除，必須加 migration／RPC。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface TransferGroupRow {
  readonly id: string
  readonly couple_id: string
  readonly from_wallet_id: string
  readonly to_wallet_id: string
  readonly amount_minor: number
  readonly fee_minor: number
  readonly occurred_on: string
  readonly note: string | null
  readonly version: number
  readonly created_at: string
  readonly updated_at: string
}

interface WalletRow {
  readonly id: string
  readonly ledger_id: string
  readonly currency: string
}

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
  readonly kind: LedgerKind
}

interface TransferGroupRefRow {
  readonly transfer_group_id: string | null
}

interface IdRow {
  readonly id: string
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function assertDateKey(name: string, value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} 必須是 YYYY-MM-DD，收到「${value}」`)
  }
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} 必須是 > 0 的整數（最小單位），收到「${value}」`)
  }
}

function assertNonNegativeInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} 必須是 >= 0 的整數（最小單位），收到「${value}」`)
  }
}

function toTransferGroup(row: TransferGroupRow): TransferGroup {
  return {
    id: row.id,
    coupleId: row.couple_id,
    fromWalletId: row.from_wallet_id,
    toWalletId: row.to_wallet_id,
    amountMinor: row.amount_minor,
    feeMinor: row.fee_minor,
    occurredOn: row.occurred_on,
    note: row.note,
    version: row.version,
  }
}

/** 目前登入者。兩筆轉帳腿的 payer_user_id 都必須是本人（insert 政策要求）。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立轉帳')
  return data.user.id
}

/** 讀帳本列（couple_id + kind）。讀不到代表不存在或無權限。 */
async function readLedger(ledgerId: string): Promise<LedgerRow> {
  const { data, error } = await supabase
    .from('ledgers')
    .select('id, couple_id, kind')
    .eq('id', ledgerId)
    .maybeSingle<LedgerRow>()

  if (error) rethrow(error)
  if (!data) throw new Error(`找不到帳本或無權限：${ledgerId}`)
  return data
}

/** 手續費的備註一定要含「轉帳手續費」，方便月結與明細一眼認出。 */
function feeNote(note: string | null): string {
  if (note === null || note.trim() === '') return '轉帳手續費'
  return `轉帳手續費：${note}`
}

/** 轉帳腿與手續費的 visibility：個人帳本 personal、旅行帳本 couple（§7.3-12）。 */
function transferVisibility(ledgerKind: LedgerKind): VisibilityScope {
  return ledgerKind === 'trip' ? 'couple' : 'personal'
}

/**
 * 盡力刪除半成品 group。
 *
 * 回傳 null 代表刪除成功；否則回傳失敗原因（給錯誤訊息用）。
 * 注意：0006 沒有 delete policy，正常情況下會回報「0 列」而不是丟錯。
 */
async function tryDiscardTransferGroup(groupId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('transfer_groups')
      .delete()
      .eq('id', groupId)
      .select('id')
      .returns<IdRow[]>()

    if (error) return error.message
    if (!data || data.length === 0) {
      return '資料庫未提供 transfer_groups 的 delete policy（0006_money.sql），無法從客戶端刪除'
    }
    return null
  } catch (error) {
    return toError(error).message
  }
}

/**
 * 寫入失敗時的補償：先嘗試清掉 group，再把原始錯誤往上拋。
 * 清理也失敗時仍以原始錯誤為主因，並在訊息裡帶上清理結果，方便事後人工處理。
 */
async function throwAfterCleanup(groupId: string, original: Error): Promise<never> {
  const cleanupError = await tryDiscardTransferGroup(groupId)

  if (cleanupError === null) {
    throw new Error(`建立轉帳失敗，已刪除轉帳分組：${original.message}`, { cause: original })
  }

  throw new Error(
    `建立轉帳失敗，且轉帳分組清理失敗（group ${groupId}）：${original.message}；清理結果：${cleanupError}`,
    { cause: original },
  )
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const transferRepo: TransferRepo = {
  /**
   * 建立轉帳：一個 group ＋ 兩筆成對交易（＋必要時一筆手續費 expense）（§7.3-1）。
   *
   * 步驟：
   *   1. 驗證 draft（金額、日期、from ≠ to）
   *   2. 取帳本（couple / kind）、目前使用者、兩個錢包（幣別與所屬帳本）
   *   3. insert transfer_groups
   *   4. 一次 insert 兩筆 transactions（＋手續費）：同一句 SQL，兩腿同生共死
   *   5. 失敗就嘗試補償刪除 group，再拋錯
   *
   * 為什麼兩腿放在同一個 insert：PostgREST 的多列 insert 是單一句 SQL，
   * 一列違反約束就整句回滾，不會出現「只寫了轉出腿」的半套資料。
   */
  async create(ledgerId: string, draft: TransferDraft): Promise<TransferGroup> {
    assertPositiveInteger('amountMinor', draft.amountMinor)
    assertNonNegativeInteger('feeMinor', draft.feeMinor)
    assertDateKey('occurredOn', draft.occurredOn)
    if (draft.fromWalletId === draft.toWalletId) {
      throw new Error('轉出與轉入錢包不可相同（transfer_groups_distinct_wallets）')
    }

    const [ledger, payerUserId] = await Promise.all([readLedger(ledgerId), getMyUserId()])

    const { data: walletRows, error: walletError } = await supabase
      .from('wallets')
      .select('id, ledger_id, currency')
      .in('id', [draft.fromWalletId, draft.toWalletId])
      .returns<WalletRow[]>()

    if (walletError) rethrow(walletError)

    const wallets = walletRows ?? []
    const fromWallet = wallets.find((wallet) => wallet.id === draft.fromWalletId)
    const toWallet = wallets.find((wallet) => wallet.id === draft.toWalletId)

    if (!fromWallet) {
      throw new Error(`找不到轉出錢包或無權限：${draft.fromWalletId}`)
    }
    if (!toWallet) {
      throw new Error(`找不到轉入錢包或無權限：${draft.toWalletId}`)
    }
    // 轉帳分組沒有 ledger_id；帳本歸屬只能靠兩個錢包都屬於同一本帳本來保證。
    if (fromWallet.ledger_id !== ledgerId) {
      throw new Error(`轉出錢包不屬於帳本 ${ledgerId}：${fromWallet.id}`)
    }
    if (toWallet.ledger_id !== ledgerId) {
      throw new Error(`轉入錢包不屬於帳本 ${ledgerId}：${toWallet.id}`)
    }

    const { data: groupRow, error: groupError } = await supabase
      .from('transfer_groups')
      .insert({
        couple_id: ledger.couple_id,
        from_wallet_id: draft.fromWalletId,
        to_wallet_id: draft.toWalletId,
        amount_minor: draft.amountMinor,
        fee_minor: draft.feeMinor,
        occurred_on: draft.occurredOn,
        note: draft.note,
      })
      .select('*')
      .single<TransferGroupRow>()

    if (groupError) rethrow(groupError)
    if (!groupRow) throw new Error('建立轉帳失敗：資料庫未回傳轉帳分組')

    const visibilityScope = transferVisibility(ledger.kind)
    const baseLeg = {
      couple_id: ledger.couple_id,
      ledger_id: ledgerId,
      category_id: null,
      fx_rate: 1,
      base_amount_minor: draft.amountMinor,
      occurred_on: draft.occurredOn,
      note: draft.note,
      payer_user_id: payerUserId,
      attribution: 'self',
      split_ratio: 0.5,
      visibility_scope: visibilityScope,
      ocr_status: 'none',
    }

    const legs: Record<string, unknown>[] = [
      {
        ...baseLeg,
        wallet_id: draft.fromWalletId,
        kind: 'transfer',
        amount_minor: -draft.amountMinor,
        currency: fromWallet.currency,
        transfer_group_id: groupRow.id,
      },
      {
        ...baseLeg,
        wallet_id: draft.toWalletId,
        kind: 'transfer',
        amount_minor: draft.amountMinor,
        currency: toWallet.currency,
        transfer_group_id: groupRow.id,
      },
    ]

    if (draft.feeMinor > 0) {
      legs.push({
        ...baseLeg,
        wallet_id: draft.fromWalletId,
        kind: 'expense',
        amount_minor: draft.feeMinor,
        base_amount_minor: draft.feeMinor,
        currency: fromWallet.currency,
        note: feeNote(draft.note),
        transfer_group_id: null,
      })
    }

    const { data: legRows, error: legError } = await supabase
      .from('transactions')
      .insert(legs)
      .select('id')
      .returns<IdRow[]>()

    if (legError) {
      return throwAfterCleanup(groupRow.id, toError(legError))
    }

    const expectedLegs = draft.feeMinor > 0 ? 3 : 2
    if (!legRows || legRows.length !== expectedLegs) {
      return throwAfterCleanup(
        groupRow.id,
        new Error(`預期寫入 ${expectedLegs} 筆交易，實際 ${legRows?.length ?? 0} 筆`),
      )
    }

    return toTransferGroup(groupRow)
  },

  /**
   * 某帳本在日期範圍內的轉帳清單（契約未指定排序／過濾細節）。
   *
   * 實作方式：
   *   transfer_groups 沒有 ledger_id，帳本歸屬只能經錢包判斷；因此先取該帳本的
   *   所有錢包 id，再取日期範圍內的 group，只留下「from 或 to 落在這本帳本」者。
   *   RLS 已把範圍限在 couple，資料量很小，這裡在客戶端再篩一次最直觀。
   *
   * 另外只回傳「仍有完整兩筆有效轉帳腿」的 group：
   *   建立失敗的孤兒 group、或其中一腿被軟刪除的 group 都不顯示，
   *   避免 UI 呈現一筆實際上沒有影響餘額的轉帳。
   * 排序：occurred_on desc, created_at desc（與交易明細一致）。
   */
  async listByRange(
    ledgerId: string,
    startDate: string,
    endDate: string,
  ): Promise<readonly TransferGroup[]> {
    assertDateKey('startDate', startDate)
    assertDateKey('endDate', endDate)

    const { data: walletRows, error: walletError } = await supabase
      .from('wallets')
      .select('id')
      .eq('ledger_id', ledgerId)
      .returns<IdRow[]>()

    if (walletError) rethrow(walletError)

    const walletIds = new Set((walletRows ?? []).map((wallet) => wallet.id))
    if (walletIds.size === 0) return []

    const { data: groupRows, error: groupError } = await supabase
      .from('transfer_groups')
      .select('*')
      .gte('occurred_on', startDate)
      .lte('occurred_on', endDate)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<TransferGroupRow[]>()

    if (groupError) rethrow(groupError)

    const groups = (groupRows ?? []).filter(
      (group) => walletIds.has(group.from_wallet_id) || walletIds.has(group.to_wallet_id),
    )
    if (groups.length === 0) return []

    const { data: legRows, error: legError } = await supabase
      .from('transactions')
      .select('transfer_group_id')
      .in(
        'transfer_group_id',
        groups.map((group) => group.id),
      )
      .eq('kind', 'transfer')
      .is('deleted_at', null)
      .returns<TransferGroupRefRow[]>()

    if (legError) rethrow(legError)

    const legCounts = new Map<string, number>()
    for (const leg of legRows ?? []) {
      if (leg.transfer_group_id === null) continue
      legCounts.set(leg.transfer_group_id, (legCounts.get(leg.transfer_group_id) ?? 0) + 1)
    }

    return groups
      .filter((group) => legCounts.get(group.id) === 2)
      .map(toTransferGroup)
  },

  /**
   * 整組軟刪除（2026-12-03 補）。
   *
   * 為什麼不是「刪一腿」：轉帳的兩腿是同一個 group 的兩面，
   * 只刪一腿會讓帳目不平衡（錢從 A 出去但沒進 B）。
   * 所以這裡把 group 內所有還有效的腿一起標記 deleted_at，
   * 保留歷史（軟刪除），group 列本身留著當稽核線索。
   */
  async softDeleteGroup(groupId: string): Promise<void> {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, version')
      .eq('transfer_group_id', groupId)
      .is('deleted_at', null)
      .returns<{ readonly id: string; readonly version: number }[]>()

    if (error) rethrow(error)

    const legs = data ?? []
    if (legs.length === 0) {
      throw new Error('找不到這筆轉帳的交易，或你沒有權限。')
    }

    const now = new Date().toISOString()
    for (const leg of legs) {
      const { error: updateError } = await supabase
        .from('transactions')
        .update({ deleted_at: now })
        .eq('id', leg.id)
        .eq('version', leg.version)

      if (updateError) rethrow(updateError)
    }
  },
}
