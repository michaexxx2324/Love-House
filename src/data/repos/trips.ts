import { ConflictError } from '../sync/version'
import { supabase } from '../supabase'
import type { Trip, TripDraft, TripRepo } from './types'

/**
 * 旅行 repository（PROJECT.md §4.2.3 旅行記帳、§4.2.4 匯率、§7.2 Trip、§7.3-5）。
 *
 * 關鍵規則：
 *   - 一個旅行對應一本 ledger（kind = 'trip'、owner_user_id = null、§7.3-10）；
 *     建立旅行必須先建帳本，再把 trips.ledger_id 指向它（0001 的觸發器
 *     app_check_trip_ledger_kind 會拒絕非 trip 帳本）。
 *   - 匯率在記帳當下寫入並保存（§7.3-5）；fxMode / fixedFxRate 只是旅行的預設值，
 *     逐筆覆寫是交易自己的 fx_rate。
 *   - 旅行帳本兩人共用，可見性由 RLS 的 app_can_see_ledger 決定（§4.2.8、§6.10）。
 *
 * 樂觀鎖的限制（重要）：
 *   TripRepo.update 的契約有 expectedVersion，Trip 型別卻沒有 version，
 *   0001_init.sql 的 trips 也只有 app_set_updated_at 觸發器、沒有 version 欄位。
 *   因此這裡無法真正比對版本；0 列受影響時仍依契約拋 ConflictError
 *   （actualVersion 無從得知，只能帶 expectedVersion），讓 UI 走一致的衝突流程。
 *   要真正的樂觀鎖必須加 migration，不是 repo 能補的。
 *
 * 建立失敗的補償：
 *   先建 ledger、再建 trip；若 trip 寫入失敗，會嘗試刪掉剛建的 ledger。
 *   但 0001 沒有提供 ledgers 的 delete policy，客戶端硬刪會被 RLS 靜默擋掉
 *   （0 列），所以清理只能盡力而為，錯誤訊息會明說清理結果。
 *
 * list() 為什麼不需要 join：
 *   Trip 契約只有 ledgerId、沒有帳本名稱等欄位；trips.ledger_id 是 not null FK
 *   （on delete cascade），且 RLS 已用 app_can_see_ledger(ledger_id) 過濾，
 *   所以單次查詢 trips 就等於「join 得到的旅行」。若日後要顯示帳本名稱，
 *   再補第二次查詢即可（本方法刻意不因 join 不到而丟資料）。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface TripRow {
  readonly id: string
  readonly ledger_id: string
  readonly name: string
  readonly destination: string | null
  readonly starts_on: string
  readonly ends_on: string | null
  readonly budget_minor: number | null
  readonly fx_mode: 'fixed' | 'live'
  readonly fixed_fx_rate: number | null
  readonly settlement_currency: string
  readonly status: 'ongoing' | 'finished'
  readonly created_at: string
  readonly updated_at: string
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

function toTrip(row: TripRow): Trip {
  return {
    id: row.id,
    ledgerId: row.ledger_id,
    name: row.name,
    destination: row.destination,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    budgetMinor: row.budget_minor,
    fxMode: row.fx_mode,
    fixedFxRate: row.fixed_fx_rate,
    settlementCurrency: row.settlement_currency,
    status: row.status,
  }
}

/** 目前登入者的 couple（§4.2.8）。建立 trip 帳本一定要有 couple 邊界。 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase.rpc('app_my_couple_id')

  if (error) rethrow(error)

  const coupleId = typeof data === 'string' ? data : null
  if (!coupleId) throw new Error('尚未配對：找不到 couple，無法建立旅行帳本（§4.2.8）')
  return coupleId
}

/** 建立旅行前的本機檢查，先把能明確擋掉的錯誤擋在寫入之前。 */
function assertTripDraft(draft: TripDraft): void {
  assertDateKey('startsOn', draft.startsOn)
  if (draft.endsOn !== null) {
    assertDateKey('endsOn', draft.endsOn)
    // ISO 日期字串可直接比大小（trips_date_range_check：ends_on >= starts_on）。
    if (draft.endsOn < draft.startsOn) {
      throw new Error(`旅行結束日不可早於開始日：${draft.startsOn} → ${draft.endsOn}`)
    }
  }
  if (draft.budgetMinor !== null && !Number.isSafeInteger(draft.budgetMinor)) {
    throw new Error(`budgetMinor 必須是整數（最小單位）或 null，收到「${draft.budgetMinor}」`)
  }
  if (draft.fixedFxRate !== null) {
    if (!Number.isFinite(draft.fixedFxRate) || draft.fixedFxRate <= 0) {
      throw new Error(`fixedFxRate 必須是 > 0 的有限數字或 null，收到「${draft.fixedFxRate}」`)
    }
  }
  if (draft.settlementCurrency.trim() === '') {
    throw new Error('settlementCurrency 不可為空')
  }
}

/** 建立時寫入 trips 的欄位（status 一律 ongoing，之後由 UI 另外改）。 */
function toInsertRow(ledgerId: string, draft: TripDraft): Record<string, unknown> {
  return {
    ledger_id: ledgerId,
    name: draft.name,
    destination: draft.destination,
    starts_on: draft.startsOn,
    ends_on: draft.endsOn,
    budget_minor: draft.budgetMinor,
    fx_mode: draft.fxMode,
    fixed_fx_rate: draft.fixedFxRate,
    settlement_currency: draft.settlementCurrency,
    status: 'ongoing',
  }
}

/** 更新時可改的欄位；ledger_id 與 status 不在 draft 內（不換帳本）。 */
function toUpdateRow(draft: TripDraft): Record<string, unknown> {
  return {
    name: draft.name,
    destination: draft.destination,
    starts_on: draft.startsOn,
    ends_on: draft.endsOn,
    budget_minor: draft.budgetMinor,
    fx_mode: draft.fxMode,
    fixed_fx_rate: draft.fixedFxRate,
    settlement_currency: draft.settlementCurrency,
  }
}

/**
 * 盡力刪除半成品 ledger。
 * 回傳 null 代表刪除成功；否則回傳失敗原因（給錯誤訊息用）。
 * 0001 沒有 ledgers 的 delete policy，正常情況下會回報「0 列」而不是丟錯。
 */
async function tryDiscardLedger(ledgerId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('ledgers')
      .delete()
      .eq('id', ledgerId)
      .select('id')
      .returns<IdRow[]>()

    if (error) return error.message
    if (!data || data.length === 0) {
      return '資料庫未提供 ledgers 的 delete policy（0001_init.sql），無法從客戶端刪除'
    }
    return null
  } catch (error) {
    return toError(error).message
  }
}

async function throwAfterCleanup(ledgerId: string, original: Error): Promise<never> {
  const cleanupError = await tryDiscardLedger(ledgerId)

  if (cleanupError === null) {
    throw new Error(`建立旅行失敗，已刪除剛建立的旅行帳本：${original.message}`, {
      cause: original,
    })
  }

  throw new Error(
    `建立旅行失敗，且旅行帳本清理失敗（ledger ${ledgerId}）：${original.message}；清理結果：${cleanupError}`,
    { cause: original },
  )
}

/** 旅行帳本建立後要有的預設分類（旅行最常用的幾類）。 */
const TRIP_DEFAULT_CATEGORIES: readonly { name: string; kind: 'expense' | 'income' }[] = [
  { name: '飲食', kind: 'expense' },
  { name: '交通', kind: 'expense' },
  { name: '住宿', kind: 'expense' },
  { name: '購物', kind: 'expense' },
  { name: '娛樂', kind: 'expense' },
  { name: '其他', kind: 'expense' },
]

/**
 * 為新的旅行帳本種一個現金錢包與常見分類。
 *
 * 沒有這個，「新增支出」會因為沒有錢包可選而完全無法儲存
 * （旅行帳本的錢包沒有其他建立入口）。失敗時整趟旅行建立視為失敗並回滾，
 * 不要留下一個記不了帳的空旅行。
 */
async function seedTripLedger(
  ledgerId: string,
  coupleId: string,
  currency: string,
): Promise<void> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError) rethrow(userError)
  const ownerId = userData.user?.id
  if (!ownerId) throw new Error('建立旅行失敗：取不到目前使用者')

  const { error: walletError } = await supabase.from('wallets').insert({
    couple_id: coupleId,
    ledger_id: ledgerId,
    owner_user_id: ownerId,
    name: '旅程現金',
    type: 'cash',
    currency,
    opening_balance_minor: 0,
  })

  if (walletError) {
    return throwAfterCleanup(ledgerId, toError(walletError))
  }

  const { error: categoryError } = await supabase.from('categories').insert(
    TRIP_DEFAULT_CATEGORIES.map((category) => ({
      couple_id: coupleId,
      ledger_id: ledgerId,
      name: category.name,
      kind: category.kind,
    })),
  )

  if (categoryError) {
    // 分類只是輔助（不影響能不能記帳），所以**不讓整趟旅行失敗**；
    // 但要留下痕跡，不要靜默吞掉。
    console.warn(
      `[trips] 旅行已建立，但預設分類寫入失敗：${toError(categoryError).message}`,
    )
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const tripRepo: TripRepo = {
  /**
   * 所有旅行（旅行總覽頁，§4.2.3）。
   * RLS 只看得到看得到帳本的旅行；新旅行（starts_on 晚的）排前面。
   * 見檔頭說明：Trip 沒有需要 join 的欄位，所以單次查詢即可，也不會因
   * 「join 不到」而丟掉資料。
   */
  async list(): Promise<readonly Trip[]> {
    const { data, error } = await supabase
      .from('trips')
      .select('*')
      .order('starts_on', { ascending: false })
      .returns<TripRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toTrip)
  },

  /** 取單一旅行；不存在或看不到時回 null（不丟錯，讓詳情頁顯示「找不到」）。 */
  async get(tripId: string): Promise<Trip | null> {
    const { data, error } = await supabase
      .from('trips')
      .select('*')
      .eq('id', tripId)
      .maybeSingle<TripRow>()

    if (error) rethrow(error)
    return data ? toTrip(data) : null
  },

  /**
   * 建立旅行（§4.2.3）：先建 kind = 'trip' 的 ledger（owner_user_id = null），
   * 再建 trips 並把 ledger_id 指向它。失敗補償見檔頭說明。
   */
  async create(draft: TripDraft): Promise<Trip> {
    assertTripDraft(draft)

    const coupleId = await getMyCoupleId()

    const { data: ledgerRow, error: ledgerError } = await supabase
      .from('ledgers')
      .insert({
        couple_id: coupleId,
        kind: 'trip',
        owner_user_id: null,
        name: draft.name,
      })
      .select('id')
      .single<IdRow>()

    if (ledgerError) rethrow(ledgerError)
    if (!ledgerRow) throw new Error('建立旅行失敗：資料庫未回傳旅行帳本')

    const { data, error } = await supabase
      .from('trips')
      .insert(toInsertRow(ledgerRow.id, draft))
      .select('*')
      .single<TripRow>()

    if (error) return throwAfterCleanup(ledgerRow.id, toError(error))
    if (!data) {
      return throwAfterCleanup(ledgerRow.id, new Error('資料庫未回傳旅行資料'))
    }

    // 建立旅行後**立刻種一個預設錢包與常見分類**。
    // 為什麼一定要做：旅行帳本的錢包/分類沒有建立入口（本地頁的 WalletForm 只建個人帳本），
    // 沒有錢包的話「新增支出」會完全無法儲存（2026-12-03 實測回報）。
    await seedTripLedger(ledgerRow.id, coupleId, draft.settlementCurrency)

    return toTrip(data)
  },

  /**
   * 更新旅行內容（§4.2.3）。
   *
   * trips 沒有 version 欄位（見檔頭），所以**不做樂觀鎖**：0 列受影響代表
   * 這趟旅行不存在或我看不到，一律拋一般錯誤，不要假裝是版本衝突。
   */
  async update(tripId: string, draft: TripDraft): Promise<Trip> {
    assertTripDraft(draft)

    const { data, error } = await supabase
      .from('trips')
      .update(toUpdateRow(draft))
      .eq('id', tripId)
      .select('*')
      .returns<TripRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) {
      throw new Error('更新旅行失敗：找不到這趟旅行，或你沒有權限。')
    }
    return toTrip(row)
  },
}
