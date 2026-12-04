import { supabase } from '../supabase'
import type { Category, CategoryDraft, CategoryRepo } from './types'

/**
 * 分類 repository（PROJECT.md §4.2.2 分類、§7.3-6）。
 *
 * 關鍵規則：
 *   - 收入／支出分類分開（kind = 'expense' | 'income'）。
 *   - 刪分類用軟刪除（categories.deleted_at），既有交易不可孤兒化（§7.3-6）；
 *     因此 listByLedger 一律排除 deleted_at 非 null 的分類。
 *   - 可見性由 RLS（categories_select_visible / insert / update）決定（§6.10）。
 *
 * 樂觀鎖的例外（重要）：
 *   CategoryRepo.update 的契約沒有 expectedVersion，0001_init.sql 的 categories
 *   也沒有 version 欄位（只有 app_set_updated_at 觸發器）。因此這裡無法做真正的
 *   版本比對；0 列受影響時只能拋一般 Error（找不到或無權限），不能假裝是
 *   ConflictError（ConflictError 需要實際版本號）。要補樂觀鎖必須改 migration。
 *
 * 錯誤一律往上拋，不吞掉。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface IdRow {
  readonly id: string
}

interface CategoryRow {
  readonly id: string
  readonly couple_id: string
  readonly ledger_id: string
  readonly name: string
  readonly kind: 'expense' | 'income'
  readonly icon: string | null
  readonly color: string | null
  readonly parent_id: string | null
  readonly deleted_at: string | null
}

interface LedgerRow {
  readonly id: string
  readonly couple_id: string
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ledgerId: row.ledger_id,
    name: row.name,
    kind: row.kind,
    icon: row.icon,
    color: row.color,
    parentId: row.parent_id,
  }
}

/**
 * 讀帳本列，取得 couple_id。
 * RLS 只看得到自己可見的帳本；讀不到就是「不存在或無權限」，
 * 這樣分類的 couple_id 一定跟著正確的帳本，呼叫方不必自己傳。
 */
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

/** 更新時可改的欄位（couple_id / ledger_id / parent_id / deleted_at 不在 draft 內）。 */
function toUpdateRow(draft: CategoryDraft): Record<string, unknown> {
  return {
    name: draft.name,
    kind: draft.kind,
    icon: draft.icon ?? null,
    color: draft.color ?? null,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const categoryRepo: CategoryRepo = {
  /**
   * 某本帳本的分類清單（已軟刪除的不回傳，§7.3-6）。
   * 排序：支出在前（kind 為 text，'expense' < 'income'），同組依名稱。
   */
  async listByLedger(ledgerId: string): Promise<readonly Category[]> {
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .order('kind', { ascending: true })
      .order('name', { ascending: true })
      .returns<CategoryRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toCategory)
  },

  /**
   * 新增分類（§4.2.2）。
   * couple_id 由帳本列推導，避免寫到別的 couple；parent_id 目前不在 draft 內，
   * 新分類一律是頂層（兩層分類的 UI 由後續版本再開）。
   */
  async create(ledgerId: string, draft: CategoryDraft): Promise<Category> {
    const ledger = await readLedger(ledgerId)

    const { data, error } = await supabase
      .from('categories')
      .insert({
        couple_id: ledger.couple_id,
        ledger_id: ledgerId,
        name: draft.name,
        kind: draft.kind,
        icon: draft.icon ?? null,
        color: draft.color ?? null,
      })
      .select('*')
      .single<CategoryRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立分類失敗：資料庫未回傳資料')
    return toCategory(data)
  },

  /**
   * 更新分類（§4.2.2）。
   *
   * 沒有 expectedVersion：categories 沒有 version 欄位（見檔頭說明）。
   * 0 列受影響（找不到／無權限）時拋 Error，讓 UI 顯示「分類已不存在」。
   */
  async update(id: string, draft: CategoryDraft): Promise<Category> {
    const { data, error } = await supabase
      .from('categories')
      .update(toUpdateRow(draft))
      .eq('id', id)
      .select('*')
      .returns<CategoryRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) throw new Error(`更新分類失敗：找不到分類或無權限（${id}）`)
    return toCategory(row)
  },

  /**
   * 軟刪除分類（§7.3-6：不可讓既有交易孤兒化）。
   *
   * 只標記 deleted_at，交易上的 category_id 仍然指向它，
   * 所以舊帳目查詢時還是能顯示分類名稱；UI 端用 `deleted_at is null` 過濾選單。
   */
  async softDelete(id: string): Promise<void> {
    const { data, error } = await supabase
      .from('categories')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .is('deleted_at', null)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)
    if (!data || data.length === 0) {
      throw new Error(`刪除分類失敗：找不到分類或無權限（${id}）`)
    }
  },
}
