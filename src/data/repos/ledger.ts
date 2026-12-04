import { supabase } from '../supabase'
import type { Ledger, LedgerKind, LedgerRepo } from './types'

/**
 * 帳本 repository（PROJECT.md §4.2.1 帳本結構、§4.2.8 可見性、§7.3-10）。
 *
 * 關鍵規則：
 *   - 每人一本 personal 帳本（owner_user_id = 本人）；trip 帳本 owner_user_id 必須為 null。
 *   - 看得到哪些帳本由 RLS（app_can_see_ledger）決定，這裡不做前端過濾（§6.10）。
 *   - personal 帳本「找不到就建立」＝ UI 第一次進本地頁時自動備妥（§4.2.1）。
 *
 * ensurePersonal 的併發考量：
 *   ledgers 沒有 (couple_id, kind, owner_user_id) 的 unique 約束，資料庫端無法
 *   用 upsert 保證冪等。這裡採「先查後插、插完再查」：同一台裝置重複呼叫一定拿到
 *   同一列；兩台裝置同時第一次呼叫時，理論上仍可能各插一列（見回報的已知限制），
 *   兩邊會以 created_at 最早的那列為準（讓兩台裝置收斂到同一本帳本）。
 *
 * 錯誤一律往上拋，不吞掉（與 events.ts / attachments.ts 一致）。
 */

/** 個人帳本的預設名稱（UI 可之後再改；目前契約沒有 rename 方法）。 */
const PERSONAL_LEDGER_NAME = '我的帳本'

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
  readonly kind: LedgerKind
  readonly owner_user_id: string | null
  readonly name: string
  readonly version: number
  readonly created_at: string
  readonly updated_at: string
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toLedger(row: LedgerRow): Ledger {
  return {
    id: row.id,
    coupleId: row.couple_id,
    kind: row.kind,
    ownerUserId: row.owner_user_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  }
}

/** 目前登入者的 couple（§4.2.8）。配對是記帳的前提，取不到就不該繼續。 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase.rpc('app_my_couple_id')

  if (error) rethrow(error)

  // 本專案沒有 generated types，rpc 的回傳在邊界手動收斂成 string。
  const coupleId = typeof data === 'string' ? data : null
  if (!coupleId) throw new Error('尚未配對：找不到 couple，無法取得個人帳本（§4.2.8）')
  return coupleId
}

/** 目前登入者。personal 帳本的 owner_user_id 必須是本人，否則 insert 政策會拒絕。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立個人帳本')
  return data.user.id
}

/**
 * 找本人的 personal 帳本。
 *
 * 用 order + limit 1 而不是 maybeSingle：若歷史上真的出現重複列（併發或手動插入），
 * 也要固定回傳同一列，不能讓不同裝置各挑一列。
 */
async function findPersonalLedger(
  coupleId: string,
  ownerUserId: string,
): Promise<LedgerRow | null> {
  const { data, error } = await supabase
    .from('ledgers')
    .select('*')
    .eq('couple_id', coupleId)
    .eq('kind', 'personal')
    .eq('owner_user_id', ownerUserId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1)
    .maybeSingle<LedgerRow>()

  if (error) rethrow(error)
  return data
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const ledgerRepo: LedgerRepo = {
  /**
   * 取得（必要時建立）目前使用者的個人帳本（§4.2.1、§4.2.7）。
   *
   * 流程：couple + 使用者 → 找既有 personal 帳本 → 沒有才 insert → 再讀一次。
   * 「再讀一次」是刻意的：即使併發導致多插一列，兩個呼叫端也會拿到同一本
   * （created_at 最早的那列），避免 UI 在不同裝置看到不同帳本。
   */
  async ensurePersonal(): Promise<Ledger> {
    const [coupleId, userId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const existing = await findPersonalLedger(coupleId, userId)
    if (existing) return toLedger(existing)

    const { data, error } = await supabase
      .from('ledgers')
      .insert({
        couple_id: coupleId,
        kind: 'personal',
        owner_user_id: userId,
        name: PERSONAL_LEDGER_NAME,
      })
      .select('*')
      .single<LedgerRow>()

    if (error) {
      // 併發落敗：別的裝置先建立了，改用它的那一列。
      const raced = await findPersonalLedger(coupleId, userId)
      if (raced) return toLedger(raced)
      rethrow(error)
    }

    const reread = await findPersonalLedger(coupleId, userId)
    if (reread) return toLedger(reread)
    if (data) return toLedger(data)
    throw new Error('建立個人帳本失敗：資料庫未回傳資料')
  },

  /**
   * 旅行帳本清單（§4.2.3 旅行總覽的資料來源）。
   * 只依 kind = 'trip' 過濾；couple 邊界與可見性由 RLS 的
   * ledgers_select_visible（app_is_couple_member + kind = trip）決定（§6.10）。
   * 新建立的旅行排在前面，方便總覽頁直接顯示。
   */
  async listTripLedgers(): Promise<readonly Ledger[]> {
    const { data, error } = await supabase
      .from('ledgers')
      .select('*')
      .eq('kind', 'trip')
      .order('created_at', { ascending: false })
      .returns<LedgerRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toLedger)
  },
}
