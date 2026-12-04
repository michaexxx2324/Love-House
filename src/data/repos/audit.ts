import { supabase } from '../supabase'
import type { AuditEntry, AuditRepo } from './types'

/**
 * 審計紀錄 repository（PROJECT.md §7.3-3、§7.2 AuditLog）。
 *
 * 契約（src/data/repos/types.ts 的 AuditEntry／AuditRepo）：
 * - 只讀：audit_logs 是 append-only（0001：只可 insert、只可讀自己 couple），
 *   這裡不提供任何寫入方法；寫入由 transactions repo 在修改／刪除時負責。
 * - `before`／`after` 是 jsonb 快照，型別是 unknown：**原樣往上傳**，
 *   不在 repository 猜測內容（摘要比對是 features 層的純函式）。
 * - 排序：`at desc`（新到舊）。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface AuditRow {
  readonly id: string
  readonly entity: string
  readonly entity_id: string
  readonly actor_user_id: string
  /** jsonb 快照；內容由寫入端決定（目前是 camelCase 的交易物件） */
  readonly before: unknown
  readonly after: unknown
  /** timestamptz（事件時間） */
  readonly at: string
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toAuditEntry(row: AuditRow): AuditEntry {
  return {
    id: row.id,
    entity: row.entity,
    entityId: row.entity_id,
    actorUserId: row.actor_user_id,
    // jsonb 的 SQL null 在這裡就是 null；其餘型別原樣保留。
    before: row.before ?? null,
    after: row.after ?? null,
    at: row.at,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

/**
 * 某個實體的修改歷史（新到舊）。
 *
 * 只查 `entity` + `entity_id` 兩欄比對，不自行過濾 couple 或可見性：
 * RLS（audit_logs_select_own_couple）是最後一道，看不到的列不會回來。
 */
async function listAuditForEntity(
  entity: string,
  entityId: string,
): Promise<readonly AuditEntry[]> {
  // 空字串查不到東西，但會讓錯誤更難懂；先給明確的中文訊息。
  if (entity.trim().length === 0) throw new Error('查詢審計紀錄時 entity 不可為空')
  if (entityId.trim().length === 0) throw new Error('查詢審計紀錄時 entityId 不可為空')

  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, entity, entity_id, actor_user_id, before, after, at')
    .eq('entity', entity)
    .eq('entity_id', entityId)
    .order('at', { ascending: false })
    .returns<AuditRow[]>()

  if (error) rethrow(error)
  return (data ?? []).map(toAuditEntry)
}

export const auditRepo: AuditRepo = {
  listForEntity: listAuditForEntity,
}
