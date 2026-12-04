import { supabase } from '../supabase'
import { ConflictError } from '../sync/version'
import type { Countdown, CountdownRepo, NewCountdown } from './types'

/**
 * 倒數／紀念日 repository（PROJECT.md §4.3、§7.2 Countdown、§8 架構紀律 2）。
 *
 * 畫面只能經這層存取資料；UI 完全不知道資料庫是 snake_case。
 * 生活是「兩人共享」（§4.2.8、Q26），所以這裡不做任何前端可見性過濾：
 * 看得到哪些列由 RLS 決定（§6.10）。
 *
 * 「下一次是哪一天」「還有幾天」不在資料庫算：資料庫只存原始 target_on，
 * 由 src/features/life/countdownMath.ts 的純函式展開（跨年、閏年、每年重複）。
 *
 * 樂觀鎖（§6.2）：update / remove 都帶 version 條件；0 列受影響＝版本衝突。
 * 軟刪除（§7.1）：remove 只寫 deleted_at；list 一律過濾 deleted_at is null。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface CountdownRow {
  readonly id: string
  readonly couple_id: string
  readonly owner_id: string
  readonly title: string
  readonly notes: string | null
  readonly target_on: string
  readonly repeats_yearly: boolean
  readonly version: number
  readonly deleted_at: string | null
  readonly created_at: string
  readonly updated_at: string
}

interface IdRow {
  readonly id: string
}

interface CoupleIdRow {
  readonly id: string
}

interface VersionRow {
  readonly version: number
}

// ---------------------------------------------------------------------------
// 共用小工具（與 events.ts / todos.ts 同一寫法：錯誤一律往上拋）
// ---------------------------------------------------------------------------

function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toCountdown(row: CountdownRow): Countdown {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ownerId: row.owner_id,
    title: row.title,
    notes: row.notes,
    targetOn: row.target_on,
    repeatsYearly: row.repeats_yearly,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }
}

/** 目前登入者的 couple（§4.2.8）；共享資料建立時一定要有 couple 邊界。 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase
    .from('couples')
    .select('id')
    .maybeSingle<CoupleIdRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('尚未配對：找不到 couple，無法存取共享倒數（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立倒數')
  return data.user.id
}

/** 讀回目前版本，用於把「0 列」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('countdowns')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

function toInsertRow(
  input: NewCountdown,
  coupleId: string,
  ownerId: string,
): Record<string, unknown> {
  return {
    couple_id: coupleId,
    owner_id: ownerId,
    title: input.title,
    notes: input.notes,
    target_on: input.targetOn,
    repeats_yearly: input.repeatsYearly,
  }
}

/** 更新時可改的欄位（couple_id / owner_id 刻意不開放修改）。 */
function toUpdateRow(input: NewCountdown): Record<string, unknown> {
  return {
    title: input.title,
    notes: input.notes,
    target_on: input.targetOn,
    repeats_yearly: input.repeatsYearly,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const countdownRepo: CountdownRepo = {
  /**
   * 未刪除的倒數（§4.3 列表）。
   * 只按 target_on 粗略排序；真正的「下次發生」排序在純函式做，
   * 因為每年重複的次序不是 target_on 的次序。
   */
  async list(): Promise<readonly Countdown[]> {
    const { data, error } = await supabase
      .from('countdowns')
      .select('*')
      .is('deleted_at', null)
      .order('target_on', { ascending: true })
      .order('created_at', { ascending: true })
      .returns<CountdownRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toCountdown)
  },

  /**
   * 建立倒數（§4.3 新增）。
   * couple_id 先查自己的 couple；owner_id 必須是本人，否則 insert 政策會拒絕（§6.10）。
   */
  async create(input: NewCountdown): Promise<Countdown> {
    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('countdowns')
      .insert(toInsertRow(input, coupleId, ownerId))
      .select('*')
      .single<CountdownRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立倒數失敗：資料庫未回傳資料')
    return toCountdown(data)
  },

  /**
   * 更新倒數（共享編輯，§4.2.8、Q26）。
   * 樂觀鎖（§6.2）：version 不符合時 update 影響 0 列 → ConflictError。
   */
  async update(id: string, input: NewCountdown, expectedVersion: number): Promise<Countdown> {
    const { data, error } = await supabase
      .from('countdowns')
      .update(toUpdateRow(input))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<CountdownRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toCountdown(row)
  },

  /**
   * 軟刪除（§7.1、§4.3 刪除）。
   * 與 update 一樣帶 version 檢查（§6.2）。
   */
  async remove(id: string, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('countdowns')
      .update({ deleted_at: new Date().toISOString() })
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
