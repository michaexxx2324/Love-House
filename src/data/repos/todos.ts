import { supabase } from '../supabase'
import { ConflictError } from '../sync/version'
import type { NewTodo, Todo, TodoRepo } from './types'

/**
 * 待辦清單 repository（PROJECT.md §4.3、§7.2 TodoItem、§8 架構紀律 2）。
 *
 * 畫面只能經這層存取資料；UI 完全不知道資料庫是 snake_case。
 * 生活是「兩人共享」（§4.2.8、Q26），所以這裡不做任何前端可見性過濾：
 * 看得到哪些列由 RLS 決定（§6.10）。指派只是負責人，不影響誰看得到。
 *
 * 樂觀鎖（§6.2）：update / setDone / remove 都帶 version 條件；0 列受影響＝版本衝突，
 * 拋出 ConflictError（src/data/sync/version.ts），由上層決定覆蓋或保留。
 *
 * 軟刪除（§7.1）：remove 只寫 deleted_at；list 一律過濾 deleted_at is null。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface TodoRow {
  readonly id: string
  readonly couple_id: string
  readonly owner_id: string
  readonly title: string
  readonly notes: string | null
  readonly assignee_user_id: string | null
  readonly due_on: string | null
  readonly done_at: string | null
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
// 共用小工具（與 events.ts 同一寫法：錯誤一律往上拋，不吞掉）
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toTodo(row: TodoRow): Todo {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ownerId: row.owner_id,
    title: row.title,
    notes: row.notes,
    assigneeUserId: row.assignee_user_id,
    dueOn: row.due_on,
    doneAt: row.done_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }
}

/**
 * 目前登入者的 couple（§4.2.8）。
 * couples 的 RLS 只回傳自己的那一列，所以這裡不需要帶任何條件。
 * 生活是共享資料，建立待辦時一定要有 couple 邊界。
 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase
    .from('couples')
    .select('id')
    .maybeSingle<CoupleIdRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('尚未配對：找不到 couple，無法存取共享待辦（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立待辦')
  return data.user.id
}

/** 讀回目前版本，用於把「0 列」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('todos')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  // 待辦不存在（或已被刪到看不到）時 actual 為 null；仍依契約拋 ConflictError。
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

/** 新待辦的欄位（不含 id / version / 時間戳，這些由資料庫產生）。 */
function toInsertRow(input: NewTodo, coupleId: string, ownerId: string): Record<string, unknown> {
  return {
    couple_id: coupleId,
    owner_id: ownerId,
    title: input.title,
    notes: input.notes,
    assignee_user_id: input.assigneeUserId,
    due_on: input.dueOn,
  }
}

/** 更新時可改的欄位（couple_id / owner_id / done_at 刻意不開放修改）。 */
function toUpdateRow(input: NewTodo): Record<string, unknown> {
  return {
    title: input.title,
    notes: input.notes,
    assignee_user_id: input.assigneeUserId,
    due_on: input.dueOn,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const todoRepo: TodoRepo = {
  /**
   * 未刪除的待辦（§4.3 列表）。
   * 排序：到期日由近到遠，未定日期排最後（nullsFirst: false）；同日再依建立時間。
   * 分組（逾期／今日／本週／之後／未定日期）在純函式做，資料庫不判斷「今天」。
   */
  async list(): Promise<readonly Todo[]> {
    const { data, error } = await supabase
      .from('todos')
      .select('*')
      .is('deleted_at', null)
      .order('due_on', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .returns<TodoRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toTodo)
  },

  /**
   * 建立待辦（§4.3 新增）。
   * 生活共享：couple_id 先查自己的 couple；owner_id 必須是本人，
   * 否則 insert 政策會拒絕（§6.10）。指派對象由 RLS 驗證是否同 couple 成員。
   */
  async create(input: NewTodo): Promise<Todo> {
    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('todos')
      .insert(toInsertRow(input, coupleId, ownerId))
      .select('*')
      .single<TodoRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立待辦失敗：資料庫未回傳資料')
    return toTodo(data)
  },

  /**
   * 更新待辦內容（共享編輯，§4.2.8、Q26）。
   * 樂觀鎖（§6.2）：version 不符合時 update 影響 0 列 → ConflictError。
   */
  async update(id: string, input: NewTodo, expectedVersion: number): Promise<Todo> {
    const { data, error } = await supabase
      .from('todos')
      .update(toUpdateRow(input))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<TodoRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toTodo(row)
  },

  /**
   * 勾選／取消完成（§4.3 可勾選）。
   *
   * 完成時間用裝置時間（與日曆刪除時間同一取捨）：PostgREST 不經自訂函式
   * 就取不到伺服器時間，而 done_at 只用來排序與顯示，不需要嚴格單調。
   * version 一樣參與樂觀鎖，避免兩人同時勾選時靜默覆蓋。
   */
  async setDone(id: string, done: boolean, expectedVersion: number): Promise<Todo> {
    const { data, error } = await supabase
      .from('todos')
      .update({ done_at: done ? new Date().toISOString() : null })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<TodoRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toTodo(row)
  },

  /**
   * 軟刪除（§7.1、§4.3 刪除）。
   * 與 update 一樣帶 version 檢查（§6.2）。
   */
  async remove(id: string, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('todos')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)

    if (!data || data.length === 0) {
      // 0 列＝版本衝突（或待辦已不可見），一律依契約拋 ConflictError。
      await throwVersionConflict(id, expectedVersion)
    }
  },
}
