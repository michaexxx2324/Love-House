import type { NewTodo } from '../../data/repos/types'
import { isValidDateKey } from './todoGrouping'

/**
 * 待辦表單的驗證（PROJECT.md §4.3）。
 *
 * 為什麼放純函式：驗證規則要能用單元測試鎖住，畫面只負責顯示錯誤。
 * 資料庫的 check 只是第二道牆（0008：title 1..200、notes <= 2000），
 * 兩邊規則必須一致；不一致時以本檔為準並回頭改 migration。
 */

export const TODO_TITLE_MAX_LENGTH = 200
export const TODO_NOTES_MAX_LENGTH = 2000

export interface TodoDraft {
  readonly title: string
  readonly notes: string
  /** null＝不指定 */
  readonly assigneeUserId: string | null
  /** null＝未定日期 */
  readonly dueOn: string | null
}

export interface TodoDraftErrors {
  readonly title?: string
  readonly notes?: string
  readonly dueOn?: string
  readonly assigneeUserId?: string
}

export type TodoDraftResult =
  | { readonly ok: true; readonly value: NewTodo }
  | { readonly ok: false; readonly errors: TodoDraftErrors }

export interface TodoValidationOptions {
  /**
   * 允許的指派對象（目前配對的成員）。有給就必須在此清單內；
   * 沒給（例如載入成員失敗）只做格式檢查，實際仍由 RLS 擋（0008）。
   */
  readonly memberIds?: readonly string[]
}

/** 空白的新待辦；預設指派給自己（最常見的用法：我自己的事）。 */
export function emptyTodoDraft(assigneeUserId: string | null = null): TodoDraft {
  return { title: '', notes: '', assigneeUserId, dueOn: null }
}

export function validateTodoDraft(
  draft: TodoDraft,
  options: TodoValidationOptions = {},
): TodoDraftResult {
  const title = draft.title.trim()
  const notes = draft.notes.trim()

  const errors: {
    title?: string
    notes?: string
    dueOn?: string
    assigneeUserId?: string
  } = {}

  if (title.length === 0) {
    errors.title = '請輸入待辦內容'
  } else if (title.length > TODO_TITLE_MAX_LENGTH) {
    errors.title = `待辦內容不可超過 ${TODO_TITLE_MAX_LENGTH} 字`
  }

  if (notes.length > TODO_NOTES_MAX_LENGTH) {
    errors.notes = `備註不可超過 ${TODO_NOTES_MAX_LENGTH} 字`
  }

  if (draft.dueOn !== null && !isValidDateKey(draft.dueOn)) {
    errors.dueOn = '到期日格式不正確（應為 YYYY-MM-DD）'
  }

  if (
    options.memberIds !== undefined &&
    draft.assigneeUserId !== null &&
    !options.memberIds.includes(draft.assigneeUserId)
  ) {
    errors.assigneeUserId = '只能指派給自己或對方'
  }

  if (
    errors.title !== undefined ||
    errors.notes !== undefined ||
    errors.dueOn !== undefined ||
    errors.assigneeUserId !== undefined
  ) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      title,
      notes: notes.length === 0 ? null : notes,
      assigneeUserId: draft.assigneeUserId,
      dueOn: draft.dueOn,
    },
  }
}
