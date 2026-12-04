import type { Attribution } from '../../lib/report/attribution'
import { ConflictError } from '../sync/version'
import { supabase } from '../supabase'
import type {
  LedgerKind,
  OcrStatus,
  Transaction,
  TransactionDraft,
  TransactionKind,
  TransactionRepo,
  VisibilityScope,
} from './types'

/**
 * 交易 repository（PROJECT.md §4.2.2 本地記帳、§4.2.5 分攤、§7.3）。
 *
 * 關鍵規則：
 *   - 金額一律最小單位整數（§7.3-4）；分攤規則不在這裡算（§7.3-8 資料與規則分離）。
 *   - 一條交易只屬於一本帳本（§7.3-7）；ledger_id 建立後不可改。
 *   - visibilityScope 與 attribution 必須一致（§7.3-12），而 0001 的觸發器
 *     app_check_transaction_visibility() 會在寫入時驗證：
 *       personal 帳本 + self   → personal
 *       personal 帳本 + shared → couple
 *       trip 帳本              → couple
 *     所以 repo 依「帳本 kind + attribution」自動推導 visibility_scope，
 *     呼叫方不需要（也不該）自己傳，避免觸發器 raise。
 *   - OCR 預設 none；recognized 不得計入報表（§7.3-11），確認流程是 M3 的事。
 *   - 可見性與寫入權限由 RLS 決定（§6.10）；payer_user_id 一律目前登入者
 *     （transactions_insert_own 的要求），呼叫方不能代別人記帳。
 *   - 樂觀鎖（§6.2）：update / softDelete 帶 version，0 列受影響＝ConflictError。
 *
 * 契約的既成事實（重要）：
 *   src/data/repos/types.ts 有兩個同名的 TransactionRepo 宣告（M0 舊介面在檔頭、
 *   M2 新介面在「記帳（M2）」段落），TypeScript 會把它們合併成 overload。因此本檔
 *   除了新的 listByRange / create(ledgerId, draft) 之外，也必須提供舊介面的
 *   listByLedger / get / create(input) / update(patch)（M2 UI 不會用到，但型別要成立）。
 *
 * 已知落差：
 *   TransactionDraft.attachmentId 在 0001_init.sql 的 transactions 沒有對應欄位
 *   （憑證是 M3 才接），因此這裡刻意不寫入，也不假裝存得起來。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface TransactionRow {
  readonly id: string
  readonly couple_id: string
  readonly ledger_id: string
  readonly wallet_id: string
  readonly category_id: string | null
  readonly kind: TransactionKind
  readonly amount_minor: number
  readonly currency: string
  readonly fx_rate: number
  readonly base_amount_minor: number
  readonly occurred_on: string
  readonly note: string | null
  readonly payer_user_id: string
  readonly attribution: Attribution
  readonly split_ratio: number
  readonly visibility_scope: VisibilityScope
  readonly ocr_status: OcrStatus
  readonly transfer_group_id: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly version: number
  readonly deleted_at: string | null
}

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
  readonly kind: LedgerKind
}

interface TransactionLedgerRow {
  readonly ledger_id: string
}

interface VersionRow {
  readonly version: number
}

interface IdRow {
  readonly id: string
}

/** 舊介面 create(input) 的參數型別（M0 TransactionRepo）。 */
type LegacyTransactionInput = Omit<
  Transaction,
  'id' | 'createdAt' | 'updatedAt' | 'version' | 'deletedAt'
>

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function assertDateKey(name: string, value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} 必須是 YYYY-MM-DD，收到「${value}」`)
  }
}

function assertInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} 必須是整數（最小單位），收到「${value}」`)
  }
}

function assertFxRate(value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`fxRate 必須是 > 0 的有限數字，收到「${value}」`)
  }
}

function assertSplitRatio(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`splitRatio 必須介於 0 與 1，收到「${value}」`)
  }
}

function toTransaction(row: TransactionRow): Transaction {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ledgerId: row.ledger_id,
    walletId: row.wallet_id,
    categoryId: row.category_id,
    kind: row.kind,
    amountMinor: row.amount_minor,
    currency: row.currency,
    fxRate: row.fx_rate,
    baseAmountMinor: row.base_amount_minor,
    occurredOn: row.occurred_on,
    note: row.note,
    payerUserId: row.payer_user_id,
    attribution: row.attribution,
    splitRatio: row.split_ratio,
    visibilityScope: row.visibility_scope,
    ocrStatus: row.ocr_status,
    transferGroupId: row.transfer_group_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }
}

/** 目前登入者。transactions_insert_own 要求 payer_user_id = auth.uid()。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立交易')
  return data.user.id
}

/**
 * 讀帳本列（couple_id + kind）。
 * RLS 只看得到自己可見的帳本；讀不到代表不存在或無權限，不繼續寫入。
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

async function readTransactionLedgerId(id: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('ledger_id')
    .eq('id', id)
    .maybeSingle<TransactionLedgerRow>()

  if (error) rethrow(error)
  return data ? data.ledger_id : null
}

async function readTransaction(id: string): Promise<TransactionRow | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', id)
    .maybeSingle<TransactionRow>()

  if (error) rethrow(error)
  return data
}

/** 讀回目前版本，用於把「0 列受影響」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  // 交易不存在（或已不可見）時 actual 為 null；仍依契約拋 ConflictError。
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

/**
 * 寫一筆審計紀錄（§7.3-3：修改歷史交易必須留痕）。
 *
 * 失敗只警告、不讓使用者的修改失敗——審計是附加資訊，
 * 但也不能靜默，所以一定要留下 console 痕跡。
 */
async function writeAudit(input: {
  readonly coupleId: string
  readonly entity: string
  readonly entityId: string
  readonly before: Transaction | null
  readonly after: Transaction | null
}): Promise<void> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError) {
    console.warn(`[transactions] 取不到使用者，略過審計：${userError.message}`)
    return
  }
  const actorId = userData.user?.id
  if (!actorId) return

  const { error } = await supabase.from('audit_logs').insert({
    couple_id: input.coupleId,
    entity: input.entity,
    entity_id: input.entityId,
    actor_user_id: actorId,
    before: input.before,
    after: input.after,
  })

  if (error) {
    console.warn(`[transactions] 審計紀錄寫入失敗：${error.message}`)
  }
}

/**
 * 依 §7.3-12 推導 visibility_scope。
 *
 * 這是「讓資料庫觸發器一定通過」的推導，不是把可見性規則搬到前端：
 * 真正的權限仍在 RLS（§6.10）；這裡只是把契約的兩個欄位填成一致的值。
 */
function visibilityFor(ledgerKind: LedgerKind, attribution: Attribution): VisibilityScope {
  if (ledgerKind === 'trip') return 'couple'
  return attribution === 'shared' ? 'couple' : 'personal'
}

/** 建立時寫入的欄位；payer / visibility / ocr 由 repo 決定，不開放呼叫方指定。 */
function toInsertRow(
  ledger: LedgerRow,
  draft: TransactionDraft,
  payerUserId: string,
): Record<string, unknown> {
  return {
    couple_id: ledger.couple_id,
    ledger_id: ledger.id,
    wallet_id: draft.walletId,
    category_id: draft.categoryId,
    kind: draft.kind,
    amount_minor: draft.amountMinor,
    currency: draft.currency,
    fx_rate: draft.fxRate,
    base_amount_minor: draft.baseAmountMinor,
    occurred_on: draft.occurredOn,
    note: draft.note,
    payer_user_id: payerUserId,
    attribution: draft.attribution,
    split_ratio: draft.splitRatio,
    visibility_scope: visibilityFor(ledger.kind, draft.attribution),
    ocr_status: 'none',
    // attachmentId：資料表沒有這個欄位（M3 才接），刻意不寫。
  }
}

/** 更新時可改的欄位；ledger / wallet 之外的關聯（payer、transfer_group）不開放。 */
function toUpdateRow(ledgerKind: LedgerKind, draft: TransactionDraft): Record<string, unknown> {
  return {
    wallet_id: draft.walletId,
    category_id: draft.categoryId,
    kind: draft.kind,
    amount_minor: draft.amountMinor,
    currency: draft.currency,
    fx_rate: draft.fxRate,
    base_amount_minor: draft.baseAmountMinor,
    occurred_on: draft.occurredOn,
    note: draft.note,
    attribution: draft.attribution,
    split_ratio: draft.splitRatio,
    visibility_scope: visibilityFor(ledgerKind, draft.attribution),
  }
}

/** 舊介面 listByLedger 的 monthKey（YYYY-MM）→ 該月日期區間。 */
function monthRange(monthKey: string): { readonly start: string; readonly end: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!match) throw new Error(`monthKey 必須是 YYYY-MM，收到「${monthKey}」`)

  const year = Number(match[1])
  const month = Number(match[2])
  if (month < 1 || month > 12) throw new Error(`monthKey 的月份不合法：${monthKey}`)

  // Date.UTC(year, month, 0) = 下個月第 0 天 = 本月最後一天。
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(lastDay).padStart(2, '0')}`,
  }
}

// ---------------------------------------------------------------------------
// 舊介面（M0 宣告）專用：把 Partial<Transaction> 轉成資料庫欄位
// ---------------------------------------------------------------------------

/**
 * 舊介面的 update(id, patch: Partial<Transaction>) 用。
 * 只送有提供的欄位；version 一律不送（由 app_bump_version 觸發器遞增）。
 */
function toLegacyPatchRow(patch: Partial<Transaction>): Record<string, unknown> {
  const row: Record<string, unknown> = {}

  if (patch.coupleId !== undefined) row.couple_id = patch.coupleId
  if (patch.ledgerId !== undefined) row.ledger_id = patch.ledgerId
  if (patch.walletId !== undefined) row.wallet_id = patch.walletId
  if (patch.categoryId !== undefined) row.category_id = patch.categoryId
  if (patch.kind !== undefined) row.kind = patch.kind
  if (patch.amountMinor !== undefined) row.amount_minor = patch.amountMinor
  if (patch.currency !== undefined) row.currency = patch.currency
  if (patch.fxRate !== undefined) row.fx_rate = patch.fxRate
  if (patch.baseAmountMinor !== undefined) row.base_amount_minor = patch.baseAmountMinor
  if (patch.occurredOn !== undefined) row.occurred_on = patch.occurredOn
  if (patch.note !== undefined) row.note = patch.note
  if (patch.payerUserId !== undefined) row.payer_user_id = patch.payerUserId
  if (patch.attribution !== undefined) row.attribution = patch.attribution
  if (patch.splitRatio !== undefined) row.split_ratio = patch.splitRatio
  if (patch.visibilityScope !== undefined) row.visibility_scope = patch.visibilityScope
  if (patch.ocrStatus !== undefined) row.ocr_status = patch.ocrStatus
  if (patch.transferGroupId !== undefined) row.transfer_group_id = patch.transferGroupId
  if (patch.deletedAt !== undefined) row.deleted_at = patch.deletedAt

  return row
}

/** 舊介面 update 的 patch 不可能帶這些「新 draft 沒有的欄位」。 */
const LEGACY_ONLY_PATCH_KEYS = [
  'id',
  'coupleId',
  'ledgerId',
  'payerUserId',
  'visibilityScope',
  'ocrStatus',
  'transferGroupId',
  'createdAt',
  'updatedAt',
  'version',
  'deletedAt',
] as const

/**
 * 區分兩條 update 路徑：
 *   - 新介面：TransactionDraft 的 11 個必填欄位都在，且沒有任何舊介面專屬欄位。
 *   - 舊介面：Partial<Transaction>（可能只帶一兩個欄位，或帶 ledgerId 等）。
 */
function isTransactionDraft(
  value: TransactionDraft | Partial<Transaction>,
): value is TransactionDraft {
  for (const key of LEGACY_ONLY_PATCH_KEYS) {
    if (key in value) return false
  }
  return (
    'walletId' in value &&
    'categoryId' in value &&
    'kind' in value &&
    'amountMinor' in value &&
    'currency' in value &&
    'fxRate' in value &&
    'baseAmountMinor' in value &&
    'occurredOn' in value &&
    'note' in value &&
    'attribution' in value &&
    'splitRatio' in value
  )
}

// ---------------------------------------------------------------------------
// 各個 repository 方法（先用具名函式，最後組裝成 transactionRepo）
// ---------------------------------------------------------------------------

/**
 * 取某帳本在某段日期內的交易（不含軟刪除）。
 *
 * 條件與排序（契約指定）：
 *   ledger_id = ledgerId、deleted_at is null、occurred_on between [start, end]、
 *   order by occurred_on desc, created_at desc。
 * 軟刪除不靠 UI 過濾，直接在 SQL 條件排除（§7.1）。
 */
async function listTransactionsByRange(
  ledgerId: string,
  startDate: string,
  endDate: string,
): Promise<readonly Transaction[]> {
  assertDateKey('startDate', startDate)
  assertDateKey('endDate', endDate)

  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    // 自己的帳本 ∪ 我可見的 shared 交易（§4.2.5-4：共享交易兩邊報表都要算）。
    // RLS 仍然是最後一道：看不到的列不會回來。
    .or(`ledger_id.eq.${ledgerId},visibility_scope.eq.couple`)
    .is('deleted_at', null)
    .gte('occurred_on', startDate)
    .lte('occurred_on', endDate)
    .order('occurred_on', { ascending: false })
    .order('created_at', { ascending: false })
    .returns<TransactionRow[]>()

  if (error) rethrow(error)
  return (data ?? []).map(toTransaction)
}

/** 舊介面：以「月份」取交易；轉成日期區間後共用同一條查詢。 */
async function listTransactionsByMonth(
  ledgerId: string,
  monthKey: string,
): Promise<readonly Transaction[]> {
  const range = monthRange(monthKey)
  return listTransactionsByRange(ledgerId, range.start, range.end)
}

/** 舊介面：以 id 取單筆（含軟刪除，deletedAt 由呼叫方自行判斷）。 */
async function getTransaction(id: string): Promise<Transaction | null> {
  const row = await readTransaction(id)
  return row ? toTransaction(row) : null
}

/**
 * 新介面：建立交易（§4.2.2、§4.2.5）。
 *
 * couple_id 由帳本列推導；payer_user_id 與 visibility_scope 由 repo 決定，
 * 避免呼叫方寫出與 ledger / attribution 不一致、會被觸發器拒絕的列（§7.3-12）。
 * ocr_status 一律 none（§7.3-11：未確認的 OCR 不得計入報表）。
 */
async function createTransactionFromDraft(
  ledgerId: string,
  draft: TransactionDraft,
): Promise<Transaction> {
  assertInteger('amountMinor', draft.amountMinor)
  assertInteger('baseAmountMinor', draft.baseAmountMinor)
  assertFxRate(draft.fxRate)
  assertSplitRatio(draft.splitRatio)
  assertDateKey('occurredOn', draft.occurredOn)

  const [ledger, payerUserId] = await Promise.all([readLedger(ledgerId), getMyUserId()])

  const { data, error } = await supabase
    .from('transactions')
    .insert(toInsertRow(ledger, draft, payerUserId))
    .select('*')
    .single<TransactionRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('建立交易失敗：資料庫未回傳資料')
  return toTransaction(data)
}

/**
 * 舊介面：建立交易（呼叫方自己帶齊 coupleId / payerUserId / visibilityScope…）。
 * M2 UI 不走這條，保留是為了讓合併後的 TransactionRepo 型別成立。
 */
async function createTransactionFromInput(input: LegacyTransactionInput): Promise<Transaction> {
  const { data, error } = await supabase
    .from('transactions')
    .insert({
      couple_id: input.coupleId,
      ledger_id: input.ledgerId,
      wallet_id: input.walletId,
      category_id: input.categoryId,
      kind: input.kind,
      amount_minor: input.amountMinor,
      currency: input.currency,
      fx_rate: input.fxRate,
      base_amount_minor: input.baseAmountMinor,
      occurred_on: input.occurredOn,
      note: input.note,
      payer_user_id: input.payerUserId,
      attribution: input.attribution,
      split_ratio: input.splitRatio,
      visibility_scope: input.visibilityScope,
      ocr_status: input.ocrStatus,
      transfer_group_id: input.transferGroupId,
    })
    .select('*')
    .single<TransactionRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('建立交易失敗：資料庫未回傳資料')
  return toTransaction(data)
}

async function createTransaction(
  ledgerId: string,
  draft: TransactionDraft,
): Promise<Transaction>
async function createTransaction(input: LegacyTransactionInput): Promise<Transaction>
async function createTransaction(
  ledgerIdOrInput: string | LegacyTransactionInput,
  maybeDraft?: TransactionDraft,
): Promise<Transaction> {
  if (typeof ledgerIdOrInput === 'string') {
    if (!maybeDraft) throw new Error('create(ledgerId, draft)：缺少 draft')
    return createTransactionFromDraft(ledgerIdOrInput, maybeDraft)
  }
  return createTransactionFromInput(ledgerIdOrInput)
}

/**
 * 新介面：更新交易（§4.2.2「事後微調」、§4.2.5-5）。
 * 不允許換帳本（ledger_id 不在 draft）；visibility_scope 會依新 attribution
 * 重算，維持 §7.3-12 的一致性。樂觀鎖：0 列受影響 → ConflictError（§6.2）。
 *
 * 注意：轉帳腿（kind = 'transfer'）若從這裡單獨修改，會與 transfer_groups
 * 的金額不同步；轉帳的編輯應走 transferRepo（介面目前未提供編輯）。
 */
async function updateTransactionFromDraft(
  id: string,
  draft: TransactionDraft,
  expectedVersion: number,
): Promise<Transaction> {
  assertInteger('amountMinor', draft.amountMinor)
  assertInteger('baseAmountMinor', draft.baseAmountMinor)
  assertFxRate(draft.fxRate)
  assertSplitRatio(draft.splitRatio)
  assertDateKey('occurredOn', draft.occurredOn)

  const ledgerId = await readTransactionLedgerId(id)
  if (!ledgerId) throw new Error(`找不到交易或無權限：${id}`)

  const [ledger, beforeRow] = await Promise.all([readLedger(ledgerId), readTransaction(id)])
  const before = beforeRow ? toTransaction(beforeRow) : null

  const { data, error } = await supabase
    .from('transactions')
    .update(toUpdateRow(ledger.kind, draft))
    .eq('id', id)
    .eq('version', expectedVersion)
    .select('*')
    .returns<TransactionRow[]>()

  if (error) rethrow(error)

  const row = data?.[0]
  if (!row) return throwVersionConflict(id, expectedVersion)

  const after = toTransaction(row)

  // §7.3-3：修改歷史交易必須留下審計紀錄（誰、什麼時候、改成什麼）。
  await writeAudit({
    coupleId: after.coupleId,
    entity: 'transactions',
    entityId: after.id,
    before,
    after,
  })

  return after
}

/** 舊介面：patch 式更新；只送有提供的欄位。 */
async function updateTransactionFromPatch(
  id: string,
  patch: Partial<Transaction>,
  expectedVersion: number,
): Promise<Transaction> {
  const row = toLegacyPatchRow(patch)

  // 空 patch：只確認版本，沒有實際變更。
  if (Object.keys(row).length === 0) {
    const current = await readTransaction(id)
    if (!current) throw new Error(`找不到交易或無權限：${id}`)
    if (current.version !== expectedVersion) {
      throw new ConflictError(id, expectedVersion, current.version)
    }
    return toTransaction(current)
  }

  const { data, error } = await supabase
    .from('transactions')
    .update(row)
    .eq('id', id)
    .eq('version', expectedVersion)
    .select('*')
    .returns<TransactionRow[]>()

  if (error) rethrow(error)

  const updated = data?.[0]
  if (!updated) return throwVersionConflict(id, expectedVersion)
  return toTransaction(updated)
}

async function updateTransaction(
  id: string,
  draft: TransactionDraft,
  expectedVersion: number,
): Promise<Transaction>
async function updateTransaction(
  id: string,
  patch: Partial<Transaction>,
  expectedVersion: number,
): Promise<Transaction>
async function updateTransaction(
  id: string,
  patchOrDraft: TransactionDraft | Partial<Transaction>,
  expectedVersion: number,
): Promise<Transaction> {
  if (isTransactionDraft(patchOrDraft)) {
    return updateTransactionFromDraft(id, patchOrDraft, expectedVersion)
  }
  return updateTransactionFromPatch(id, patchOrDraft, expectedVersion)
}

/**
 * 軟刪除（§7.1、§7.3-3：歷史交易保留、硬刪除不開放）。
 * 與 update 一樣帶 version 檢查（§6.2）。
 */
async function softDeleteTransaction(id: string, expectedVersion: number): Promise<void> {
  const beforeRow = await readTransaction(id)
  const before = beforeRow ? toTransaction(beforeRow) : null

  const { data, error } = await supabase
    .from('transactions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('version', expectedVersion)
    .select('id')
    .returns<IdRow[]>()

  if (error) rethrow(error)

  if (!data || data.length === 0) {
    // 0 列＝版本衝突（或交易已不可見），一律依契約拋 ConflictError。
    await throwVersionConflict(id, expectedVersion)
  }

  if (before) {
    await writeAudit({
      coupleId: before.coupleId,
      entity: 'transactions',
      entityId: before.id,
      before,
      after: null,
    })
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const transactionRepo: TransactionRepo = {
  listByRange: listTransactionsByRange,
  create: createTransaction,
  update: updateTransaction,
  softDelete: softDeleteTransaction,
}
