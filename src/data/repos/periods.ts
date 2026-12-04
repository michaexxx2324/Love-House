import { supabase } from '../supabase'
import { ConflictError } from '../sync/version'
import type { NewPeriodLog, PeriodLog, PeriodLogRepo } from './types'

/**
 * 經期記錄 repository（PROJECT.md §4.3 M4.3、§7.2 PeriodLog、§8 架構紀律 2）。
 *
 * 一次經期一列，只記開始日與備註。
 * 週期長度、下次預測、易孕期**不在資料庫算**：交給
 * src/features/life/periodMath.ts 的純函式（可測、可改公式而不動資料）。
 *
 * 生活兩人共享（§4.2.8、Q26），這裡不做前端可見性過濾；看得到哪些列由 RLS 決定。
 * 樂觀鎖（§6.2）：update / remove 帶 version；0 列受影響＝版本衝突。
 * 軟刪除（§7.1）：remove 只寫 deleted_at；list 過濾 deleted_at is null。
 */

interface PeriodLogRow {
  readonly id: string
  readonly couple_id: string
  readonly owner_id: string
  readonly started_on: string
  readonly note: string | null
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

function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toPeriodLog(row: PeriodLogRow): PeriodLog {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ownerId: row.owner_id,
    startedOn: row.started_on,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }
}

async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase
    .from('couples')
    .select('id')
    .maybeSingle<CoupleIdRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('尚未配對：找不到 couple，無法存取共享經期記錄（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法新增經期記錄')
  return data.user.id
}

async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('period_logs')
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

function toUpdateRow(input: NewPeriodLog): Record<string, unknown> {
  return { started_on: input.startedOn, note: input.note }
}

export const periodLogRepo: PeriodLogRepo = {
  /** 未刪除的經期記錄，新的在前（§4.3）；週期計算由呼叫方純函式處理。 */
  async list(): Promise<readonly PeriodLog[]> {
    const { data, error } = await supabase
      .from('period_logs')
      .select('*')
      .is('deleted_at', null)
      .order('started_on', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<PeriodLogRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toPeriodLog)
  },

  async create(input: NewPeriodLog): Promise<PeriodLog> {
    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('period_logs')
      .insert({
        couple_id: coupleId,
        owner_id: ownerId,
        started_on: input.startedOn,
        note: input.note,
      })
      .select('*')
      .single<PeriodLogRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('新增經期記錄失敗：資料庫未回傳資料')
    return toPeriodLog(data)
  },

  async update(id: string, input: NewPeriodLog, expectedVersion: number): Promise<PeriodLog> {
    const { data, error } = await supabase
      .from('period_logs')
      .update(toUpdateRow(input))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<PeriodLogRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toPeriodLog(row)
  },

  async remove(id: string, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('period_logs')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)
    if (!data || data.length === 0) await throwVersionConflict(id, expectedVersion)
  },
}
