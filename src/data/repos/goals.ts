import { ConflictError } from '../sync/version'
import { supabase } from '../supabase'
import type {
  Goal,
  GoalDeposit,
  GoalDepositDraft,
  GoalDraft,
  GoalRepo,
  GoalVisibility,
} from './types'

/**
 * 存錢目標 repository（PROJECT.md §4.2.2「存錢目標」、§7.2 Goal）。
 *
 * 關鍵規則：
 *   - 目標屬於個人帳本；visibility = 'personal' 只有本人看得到（§4.2.8），
 *     visibility = 'couple' 兩人都看得到（0007_goal_deposits.sql）。
 *   - target_minor > 0、saved_minor >= 0 是資料庫約束（0006_money.sql）；
 *     savedMinor 由應用層維護（G3），沒有「自動跟著交易變動」。
 *   - deposit 是「存入／提出」的正規入口（帶一筆轉帳交易，0007）：
 *     先讀 goal／wallet → 寫 goal_deposits → 寫 transactions → 回填
 *     transaction_id → 以 version 條件更新 saved_minor。失敗補償見下方註解。
 *   - addSaved 是舊介面（只改 saved_minor，不產生交易／存款紀錄），
 *     目前 GoalList 還在用；新 UI 應改用 deposit，語意才對得上錢包餘額。
 *   - owner_user_id 一律目前登入者（goals_insert_own 的要求），不接受呼叫方指定。
 *   - 可見性／寫入權限由 RLS 決定（§6.10）。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface GoalRow {
  readonly id: string
  readonly couple_id: string
  readonly ledger_id: string
  readonly owner_user_id: string
  readonly name: string
  readonly target_minor: number
  readonly saved_minor: number
  readonly currency: string
  readonly target_date: string | null
  readonly linked_wallet_id: string | null
  readonly archived: boolean
  readonly version: number
  readonly visibility: GoalVisibility
  readonly created_at: string
  readonly updated_at: string
}

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
}

interface WalletRow {
  readonly id: string
  readonly couple_id: string
  readonly ledger_id: string
  readonly owner_user_id: string
  readonly currency: string
  readonly archived: boolean
}

interface GoalDepositRow {
  readonly id: string
  readonly goal_id: string
  readonly wallet_id: string
  readonly amount_minor: number
  readonly occurred_on: string
  readonly note: string | null
  readonly created_by: string
  readonly created_at: string
  readonly transaction_id: string | null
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

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} 必須是 > 0 的整數（最小單位），收到「${value}」`)
  }
}

function assertDateKey(name: string, value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} 必須是 YYYY-MM-DD，收到「${value}」`)
  }
}

function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ledgerId: row.ledger_id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    targetMinor: row.target_minor,
    savedMinor: row.saved_minor,
    currency: row.currency,
    targetDate: row.target_date,
    linkedWalletId: row.linked_wallet_id,
    archived: row.archived,
    version: row.version,
    visibility: row.visibility,
  }
}

function toGoalDeposit(row: GoalDepositRow): GoalDeposit {
  return {
    id: row.id,
    goalId: row.goal_id,
    walletId: row.wallet_id,
    amountMinor: row.amount_minor,
    occurredOn: row.occurred_on,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
    transactionId: row.transaction_id,
  }
}

/** 目前登入者。goals_insert_own 要求 owner_user_id = auth.uid()。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立存錢目標')
  return data.user.id
}

/** 讀帳本列取得 couple_id；RLS 讀不到＝不存在或無權限。 */
async function readLedger(ledgerId: string): Promise<LedgerRow> {
  const { data, error } = await supabase
    .from('ledgers')
    .select('id, couple_id')
    .eq('id', ledgerId)
    .maybeSingle<LedgerRow>()

  if (error) rethrow(error)
  if (!data) throw new Error(`找不到帳本或無權限：${ledgerId}`)
  return data
}

/** 讀目標列；RLS 讀不到＝不存在、無權限，或不是自己的私人目標。 */
async function readGoal(goalId: string): Promise<GoalRow> {
  const { data, error } = await supabase
    .from('goals')
    .select('*')
    .eq('id', goalId)
    .maybeSingle<GoalRow>()

  if (error) rethrow(error)
  if (!data) throw new Error(`找不到存錢目標或無權限：${goalId}`)
  return data
}

/** 讀錢包列；存入／提出的交易要記在錢包所屬的帳本（§7.3-7）。 */
async function readWallet(walletId: string): Promise<WalletRow> {
  const { data, error } = await supabase
    .from('wallets')
    .select('id, couple_id, ledger_id, owner_user_id, currency, archived')
    .eq('id', walletId)
    .maybeSingle<WalletRow>()

  if (error) rethrow(error)
  if (!data) throw new Error(`找不到錢包或無權限：${walletId}`)
  return data
}

/**
 * 補償：刪掉剛建立的存款紀錄。
 *
 * 只有「交易還沒建立成功」時會走這裡（步驟 4 失敗）。刪不掉也不能蓋掉
 * 原本的錯誤，所以只留警告，讓呼叫方看到真正的原因。
 */
async function compensateDeleteDeposit(depositId: string): Promise<void> {
  const { error } = await supabase.from('goal_deposits').delete().eq('id', depositId)
  if (error) {
    console.warn(`[goals] 補償刪除存款紀錄失敗（${depositId}）：${error.message}`)
  }
}

/** 讀回目前版本，用於把「0 列受影響」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('goals')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  // 目標不存在（或已不可見）時 actual 為 null；仍依契約拋 ConflictError。
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

/** 更新時可改的欄位；saved_minor 只能經 deposit／addSaved、archived 目前沒有介面。 */
function toUpdateRow(draft: GoalDraft): Record<string, unknown> {
  return {
    name: draft.name,
    target_minor: draft.targetMinor,
    currency: draft.currency,
    target_date: draft.targetDate,
    linked_wallet_id: draft.linkedWalletId,
    visibility: draft.visibility,
  }
}

/** 存款／提出時交易備註的預設文字（呼叫方沒有給 note 時）。 */
function depositNote(draft: GoalDepositDraft, goal: GoalRow): string {
  const direction = draft.amountMinor > 0 ? '存入' : '提出'
  return `${direction}目標：${goal.name}`
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

/**
 * 現有 GoalList 還在呼叫 addSaved（只改 saved_minor，不產生交易），
 * 但 GoalRepo 契約（types.ts，不可改）沒有它。用本地介面保留，
 * 讓舊畫面不會因為這次新增 deposit 而壞掉；新畫面請改用 deposit。
 */
interface GoalRepoWithLegacyAdjust extends GoalRepo {
  addSaved(id: string, deltaMinor: number, expectedVersion: number): Promise<Goal>
}

export const goalRepo: GoalRepoWithLegacyAdjust = {
  /**
   * 某本帳本的存錢目標清單（含已歸檔，由 UI 決定是否顯示）。
   * 未歸檔優先，同組依建立順序。
   *
   * 2026-12-03 修正：**同時包含對方建立的「共同」目標**。
   * 共同目標依資料模型掛在建立者的個人帳本，只查自己的 ledger 會讓對方
   * 完全看不到它——那「共同」就失去意義。RLS 已經確保看不到的不會回來。
   */
  async listByLedger(ledgerId: string): Promise<readonly Goal[]> {
    const { data, error } = await supabase
      .from('goals')
      .select('*')
      .or(`ledger_id.eq.${ledgerId},visibility.eq.couple`)
      .order('archived', { ascending: true })
      .order('created_at', { ascending: true })
      .returns<GoalRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toGoal)
  },

  /**
   * 建立存錢目標（§4.2.2）。
   * couple_id 由帳本列推導、owner_user_id 取目前登入者；saved_minor 從 0 開始。
   */
  async create(ledgerId: string, draft: GoalDraft): Promise<Goal> {
    assertPositiveInteger('targetMinor', draft.targetMinor)
    if (draft.targetDate !== null) assertDateKey('targetDate', draft.targetDate)

    const [ledger, ownerUserId] = await Promise.all([readLedger(ledgerId), getMyUserId()])

    const { data, error } = await supabase
      .from('goals')
      .insert({
        couple_id: ledger.couple_id,
        ledger_id: ledgerId,
        owner_user_id: ownerUserId,
        name: draft.name,
        target_minor: draft.targetMinor,
        saved_minor: 0,
        currency: draft.currency,
        target_date: draft.targetDate,
        linked_wallet_id: draft.linkedWalletId,
        visibility: draft.visibility,
      })
      .select('*')
      .single<GoalRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立存錢目標失敗：資料庫未回傳資料')
    return toGoal(data)
  },

  /**
   * 更新目標內容（名稱／目標金額／幣別／期限／綁定錢包）。
   * 不動 saved_minor 與 archived。樂觀鎖：0 列受影響 → ConflictError（§6.2）。
   */
  async update(id: string, draft: GoalDraft, expectedVersion: number): Promise<Goal> {
    assertPositiveInteger('targetMinor', draft.targetMinor)
    if (draft.targetDate !== null) assertDateKey('targetDate', draft.targetDate)

    const { data, error } = await supabase
      .from('goals')
      .update(toUpdateRow(draft))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<GoalRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toGoal(row)
  },

  /**
   * 存入／提出（§4.2.2 進度、§7.3-1/2/4/7；0007_goal_deposits.sql）。
   *
   * 順序（失敗時反向補償）：
   *   1. 讀 goal（couple / ledger / visibility / saved / version）與 wallet
   *   2. 驗證金額 ≠ 0、提出不可超過已存、錢包與目標同 couple（私人目標只用自己的錢包）
   *   3. insert goal_deposits（transaction_id 先 null）
   *   4. insert 一筆 kind = 'transfer' 的交易（存入為負、提出為正）
   *   5. 回填 goal_deposits.transaction_id
   *   6. 以 version 條件更新 goals.saved_minor
   *
   * 補償策略（刻意選「不回滾」的地方有寫原因）：
   *   - 步驟 4 失敗 → 刪掉步驟 3 的存款紀錄，再把原錯誤往上拋。
   *   - 步驟 5 失敗 → 交易已建立，transactions 沒有 delete 政策（0001），
   *     硬刪不可能；保留兩列並在錯誤訊息寫清楚，讓呼叫方能重試回填。
   *   - 步驟 6 版本衝突 → 依契約拋 ConflictError，訊息明說
   *     「存款紀錄已建立但目標金額未更新」，並附上兩個 id 方便人工修正；
   *     不嘗試回滾（見上，交易無法硬刪，且保留痕跡比默默消失可追查）。
   */
  async deposit(goalId: string, draft: GoalDepositDraft): Promise<GoalDeposit> {
    assertInteger('amountMinor', draft.amountMinor)
    if (draft.amountMinor === 0) {
      throw new Error('存款／提出金額不可為 0')
    }
    assertDateKey('occurredOn', draft.occurredOn)

    const [goal, wallet, myUserId] = await Promise.all([
      readGoal(goalId),
      readWallet(draft.walletId),
      getMyUserId(),
    ])

    if (wallet.couple_id !== goal.couple_id) {
      throw new Error(
        `錢包與存錢目標不屬於同一對：wallet=${draft.walletId}、goal=${goalId}`,
      )
    }
    // 私人目標的錢只能是自己的；共同目標允許兩人各自的錢包（§4.2.8）。
    if (goal.visibility === 'personal' && wallet.owner_user_id !== myUserId) {
      throw new Error('私人存錢目標只能使用自己的錢包')
    }
    if (draft.amountMinor < 0 && -draft.amountMinor > goal.saved_minor) {
      throw new Error(
        `提出金額不得超過已存金額：已存 ${goal.saved_minor}，提出 ${-draft.amountMinor}`,
      )
    }

    const transactionNote =
      draft.note !== null && draft.note.trim().length > 0
        ? draft.note
        : depositNote(draft, goal)
    const visibilityScope = goal.visibility === 'couple' ? 'couple' : 'personal'
    // 0001 的 transactions_check_visibility：
    //   personal 帳本 + self   → visibility_scope 必須 personal
    //   personal 帳本 + shared → visibility_scope 必須 couple
    // 共同目標要讓另一半看得到交易，只能記成 shared；轉帳不計入收支，
    // 所以 split_ratio 0.5 不會改變任何月結數字（§7.3-1）。
    const attribution = goal.visibility === 'couple' ? 'shared' : 'self'

    // 3. 存款紀錄先落地；transaction_id 等交易建立後再回填。
    const { data: createdDeposit, error: depositError } = await supabase
      .from('goal_deposits')
      .insert({
        couple_id: goal.couple_id,
        goal_id: goalId,
        wallet_id: draft.walletId,
        transaction_id: null,
        amount_minor: draft.amountMinor,
        occurred_on: draft.occurredOn,
        note: draft.note,
        created_by: myUserId,
      })
      .select('*')
      .single<GoalDepositRow>()

    if (depositError) rethrow(depositError)
    if (!createdDeposit) throw new Error('建立存款紀錄失敗：資料庫未回傳資料')

    // 4. 連帶交易：記在錢包所屬帳本（§7.3-7），存入＝轉出（負）、提出＝轉入（正）。
    const { data: createdTransaction, error: transactionError } = await supabase
      .from('transactions')
      .insert({
        couple_id: goal.couple_id,
        ledger_id: wallet.ledger_id,
        wallet_id: draft.walletId,
        category_id: null,
        kind: 'transfer',
        amount_minor: -draft.amountMinor,
        currency: wallet.currency,
        fx_rate: 1,
        base_amount_minor: Math.abs(draft.amountMinor),
        occurred_on: draft.occurredOn,
        note: transactionNote,
        payer_user_id: myUserId,
        attribution,
        split_ratio: 0.5,
        visibility_scope: visibilityScope,
        ocr_status: 'confirmed',
        transfer_group_id: null,
      })
      .select('id')
      .single<IdRow>()

    if (transactionError || !createdTransaction) {
      await compensateDeleteDeposit(createdDeposit.id)
      if (transactionError) rethrow(transactionError)
      throw new Error('建立存款交易失敗：資料庫未回傳資料')
    }

    // 5. 回填關聯。
    const { error: linkError } = await supabase
      .from('goal_deposits')
      .update({ transaction_id: createdTransaction.id })
      .eq('id', createdDeposit.id)

    if (linkError) {
      throw new Error(
        `存款紀錄 ${createdDeposit.id} 與交易 ${createdTransaction.id} 已建立，` +
          `但回填 transaction_id 失敗：${linkError.message}`,
      )
    }

    // 6. 進度更新；帶讀到的 version（§6.2）。
    const nextSaved = goal.saved_minor + draft.amountMinor
    const { data: updated, error: updateError } = await supabase
      .from('goals')
      .update({ saved_minor: nextSaved })
      .eq('id', goalId)
      .eq('version', goal.version)
      .select('id')
      .returns<IdRow[]>()

    if (updateError) rethrow(updateError)

    if (!updated || updated.length === 0) {
      const actual = await readVersion(goalId)
      const conflict = new ConflictError(goalId, goal.version, actual ?? goal.version)
      conflict.message =
        `${conflict.message}；存款紀錄已建立但目標金額未更新` +
        `（goal_deposit=${createdDeposit.id}, transaction=${createdTransaction.id}）`
      throw conflict
    }

    return { ...toGoalDeposit(createdDeposit), transactionId: createdTransaction.id }
  },

  /** 某個目標的存款歷史（新到舊）：occurred_on desc, created_at desc。 */
  async listDeposits(goalId: string): Promise<readonly GoalDeposit[]> {
    const { data, error } = await supabase
      .from('goal_deposits')
      .select('*')
      .eq('goal_id', goalId)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<GoalDepositRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toGoalDeposit)
  },

  /**
   * 舊介面：只改 saved_minor，不產生存款紀錄／交易（GoalList 目前還在用）。
   * 新程式請用 deposit，否則錢包餘額與目標進度會對不上。
   *
   * 為什麼要先讀再寫：PostgREST 不能送「saved_minor = saved_minor + delta」
   * 這種運算式，只能在應用層算新值；為避免用過期資料覆蓋，先用讀到的列確認
   * version === expectedVersion，再以 version 條件更新。讀到寫之間若別人先改，
   * 更新會影響 0 列 → ConflictError。
   */
  async addSaved(id: string, deltaMinor: number, expectedVersion: number): Promise<Goal> {
    assertInteger('deltaMinor', deltaMinor)

    const { data: current, error: readError } = await supabase
      .from('goals')
      .select('*')
      .eq('id', id)
      .maybeSingle<GoalRow>()

    if (readError) rethrow(readError)
    if (!current) throw new Error(`找不到存錢目標或無權限：${id}`)
    if (current.version !== expectedVersion) {
      throw new ConflictError(id, expectedVersion, current.version)
    }

    const nextSaved = current.saved_minor + deltaMinor
    if (nextSaved < 0) {
      throw new Error(`已存金額不得小於 0：目前 ${current.saved_minor}，變動 ${deltaMinor}`)
    }

    const { data, error } = await supabase
      .from('goals')
      .update({ saved_minor: nextSaved })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<GoalRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toGoal(row)
  },
}
