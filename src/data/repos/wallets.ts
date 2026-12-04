import { ConflictError } from '../sync/version'
import { supabase } from '../supabase'
import type { LedgerKind, Wallet, WalletDraft, WalletRepo, WalletType } from './types'

/**
 * 錢包 repository（PROJECT.md §4.2.2 錢包、§7.3-2、§7.3-6、§7.4）。
 *
 * 關鍵規則：
 *   - 餘額只能由「期初 + Σ交易」計算，不允許手動填當前餘額（§7.3-2）；
 *     所以這裡只維護 opening_balance_minor，沒有 setBalance。
 *   - 不硬刪錢包，只能歸檔（archived）：歷史交易才不會孤兒化（§7.3-6）。
 *   - 負債用應收／應付、信用卡錢包表達，不另建表（§7.4）。
 *   - 可見性由 RLS 決定（wallets_select_visible / insert / update，見 0001_init.sql
 *     D5）；這裡不重複做前端過濾（§6.10）。
 *   - 樂觀鎖（§6.2）：update / setArchived 都帶 version；0 列受影響＝ConflictError。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface WalletRow {
  readonly id: string
  readonly couple_id: string
  readonly ledger_id: string
  readonly owner_user_id: string
  readonly name: string
  readonly type: WalletType
  readonly opening_balance_minor: number
  readonly currency: string
  readonly archived: boolean
  readonly version: number
  readonly created_at: string
  readonly updated_at: string
}

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
  readonly kind: LedgerKind
}

interface VersionRow {
  readonly version: number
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

function assertInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} 必須是整數（最小單位），收到「${value}」`)
  }
}

function toWallet(row: WalletRow): Wallet {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ledgerId: row.ledger_id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    type: row.type,
    openingBalanceMinor: row.opening_balance_minor,
    currency: row.currency,
    archived: row.archived,
    version: row.version ?? 1,
  }
}

/** 目前登入者。新增錢包時 owner_user_id 一定是本人（RLS 的 insert 政策要求）。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立錢包')
  return data.user.id
}

/**
 * 讀帳本列，取得 couple_id。
 *
 * 為什麼不直接信任呼叫方傳進來的 ledgerId：RLS 只看得到自己可見的帳本，
 * 讀不到就代表「不存在或無權限」，這樣 wallet 的 couple_id 一定跟著正確的帳本。
 */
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

/** 讀回目前版本，用於把「0 列受影響」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('wallets')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  // 錢包不存在（或已不可見）時 actual 為 null；仍依契約拋 ConflictError。
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

function toUpdateRow(draft: WalletDraft): Record<string, unknown> {
  return {
    name: draft.name,
    type: draft.type,
    currency: draft.currency,
    opening_balance_minor: draft.openingBalanceMinor,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const walletRepo: WalletRepo = {
  /**
   * 某本帳本的錢包清單（含已歸檔）。
   *
   * 刻意不濾掉 archived：舊交易仍要對得到錢包（§7.3-6），而且歸檔錢包可能
   * 還需要顯示在「歷史／已封存」區塊；要不要隱藏由 UI 決定。
   * 排序：未歸檔優先（false 在前），同組依建立順序。
   */
  async listByLedger(ledgerId: string): Promise<readonly Wallet[]> {
    const { data, error } = await supabase
      .from('wallets')
      .select('*')
      .eq('ledger_id', ledgerId)
      .order('archived', { ascending: true })
      .order('created_at', { ascending: true })
      .returns<WalletRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toWallet)
  },

  /**
   * 新增錢包（§4.2.2）。
   *
   * couple_id 由帳本列推導、owner_user_id 取目前登入者，呼叫方不需要（也不能）
   * 自己指定，避免把錢包寫進別人的 couple／帳本。
   */
  async create(ledgerId: string, draft: WalletDraft): Promise<Wallet> {
    assertInteger('openingBalanceMinor', draft.openingBalanceMinor)

    const [ledger, ownerUserId] = await Promise.all([readLedger(ledgerId), getMyUserId()])

    const { data, error } = await supabase
      .from('wallets')
      .insert({
        couple_id: ledger.couple_id,
        ledger_id: ledgerId,
        owner_user_id: ownerUserId,
        name: draft.name,
        type: draft.type,
        opening_balance_minor: draft.openingBalanceMinor,
        currency: draft.currency,
      })
      .select('*')
      .single<WalletRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立錢包失敗：資料庫未回傳資料')
    return toWallet(data)
  },

  /**
   * 更新錢包名稱／類型／幣別／期初餘額（§7.3-2）。
   * 餘額本身不可直接改，只能改期初；差額要用調整分錄補（§7.3-3，M2.6 再做）。
   * 樂觀鎖：version 不符 → update 影響 0 列 → ConflictError（§6.2）。
   */
  async update(id: string, draft: WalletDraft, expectedVersion: number): Promise<Wallet> {
    assertInteger('openingBalanceMinor', draft.openingBalanceMinor)

    const { data, error } = await supabase
      .from('wallets')
      .update(toUpdateRow(draft))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<WalletRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toWallet(row)
  },

  /**
   * 歸檔／取消歸檔（§7.3-6：不硬刪，歷史交易不可孤兒化）。
   * 與 update 一樣帶 version 檢查（§6.2）。
   */
  async setArchived(id: string, archived: boolean, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('wallets')
      .update({ archived })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)

    if (!data || data.length === 0) {
      await throwVersionConflict(id, expectedVersion)
    }
  },
}
