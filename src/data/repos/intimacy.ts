import { supabase } from '../supabase'
import { ConflictError } from '../sync/version'
import type { IntimacyLog, IntimacyLogRepo, NewIntimacyLog } from './types'

/**
 * 親密記錄 repository（PROJECT.md §4.3 M4.3、§7.2 IntimacyLog、§8 架構紀律 2）。
 *
 * 日期＋心情（短文字）＋備註；不進任何統計、不與記帳或日曆連動（§4.3）。
 * 生活兩人共享（§4.2.8、Q26）；不加第二道 PIN，裝置層靠 §6.8 app 鎖。
 *
 * 樂觀鎖（§6.2）、軟刪除（§7.1）與其他生活表一致。
 */

interface IntimacyLogRow {
  readonly id: string
  readonly couple_id: string
  readonly owner_id: string
  readonly occurred_on: string
  readonly mood: string | null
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

function toIntimacyLog(row: IntimacyLogRow): IntimacyLog {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ownerId: row.owner_id,
    occurredOn: row.occurred_on,
    mood: row.mood,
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
  if (!data) throw new Error('尚未配對：找不到 couple，無法存取共享記錄（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法新增記錄')
  return data.user.id
}

async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('intimacy_logs')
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

function toUpdateRow(input: NewIntimacyLog): Record<string, unknown> {
  return {
    occurred_on: input.occurredOn,
    mood: input.mood,
    note: input.note,
  }
}

export const intimacyLogRepo: IntimacyLogRepo = {
  /** 未刪除的記錄，新的在前。 */
  async list(): Promise<readonly IntimacyLog[]> {
    const { data, error } = await supabase
      .from('intimacy_logs')
      .select('*')
      .is('deleted_at', null)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<IntimacyLogRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toIntimacyLog)
  },

  async create(input: NewIntimacyLog): Promise<IntimacyLog> {
    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('intimacy_logs')
      .insert({
        couple_id: coupleId,
        owner_id: ownerId,
        occurred_on: input.occurredOn,
        mood: input.mood,
        note: input.note,
      })
      .select('*')
      .single<IntimacyLogRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('新增記錄失敗：資料庫未回傳資料')
    return toIntimacyLog(data)
  },

  async update(id: string, input: NewIntimacyLog, expectedVersion: number): Promise<IntimacyLog> {
    const { data, error } = await supabase
      .from('intimacy_logs')
      .update(toUpdateRow(input))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<IntimacyLogRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toIntimacyLog(row)
  },

  async remove(id: string, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('intimacy_logs')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)
    if (!data || data.length === 0) await throwVersionConflict(id, expectedVersion)
  },
}
