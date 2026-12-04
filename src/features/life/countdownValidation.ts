import type { NewCountdown } from '../../data/repos/types'
import { isValidDateKey } from './todoGrouping'

/**
 * 倒數表單的驗證（PROJECT.md §4.3 M4.2）。
 *
 * 與 0009 的 check 約束一致：標題 1..200、備註 <= 2000；
 * target_on 由表單保證必填且是真實日期（資料庫的 date 型別只擋格式不對的值，
 * 這裡先擋「空白」與「2026-02-30」這種使用者輸入）。
 */

export const COUNTDOWN_TITLE_MAX_LENGTH = 200
export const COUNTDOWN_NOTES_MAX_LENGTH = 2000

export interface CountdownDraft {
  readonly title: string
  readonly notes: string
  /** null＝尚未選日期（送出時必填） */
  readonly targetOn: string | null
  readonly repeatsYearly: boolean
}

export interface CountdownDraftErrors {
  readonly title?: string
  readonly notes?: string
  readonly targetOn?: string
}

export type CountdownDraftResult =
  | { readonly ok: true; readonly value: NewCountdown }
  | { readonly ok: false; readonly errors: CountdownDraftErrors }

/** 空白的新倒數：預設不每年重複（多數一次性旅行倒數）。 */
export function emptyCountdownDraft(): CountdownDraft {
  return { title: '', notes: '', targetOn: null, repeatsYearly: false }
}

export function validateCountdownDraft(draft: CountdownDraft): CountdownDraftResult {
  const title = draft.title.trim()
  const notes = draft.notes.trim()
  const errors: { title?: string; notes?: string; targetOn?: string } = {}

  if (title.length === 0) {
    errors.title = '請輸入倒數名稱'
  } else if (title.length > COUNTDOWN_TITLE_MAX_LENGTH) {
    errors.title = `名稱不可超過 ${COUNTDOWN_TITLE_MAX_LENGTH} 字`
  }

  if (notes.length > COUNTDOWN_NOTES_MAX_LENGTH) {
    errors.notes = `備註不可超過 ${COUNTDOWN_NOTES_MAX_LENGTH} 字`
  }

  if (draft.targetOn === null) {
    errors.targetOn = '請選擇目標日期'
  } else if (!isValidDateKey(draft.targetOn)) {
    errors.targetOn = '日期格式不正確（應為 YYYY-MM-DD）'
  }

  if (errors.title !== undefined || errors.notes !== undefined || errors.targetOn !== undefined) {
    return { ok: false, errors }
  }

  // targetOn 已在上面驗證非 null；TypeScript 不會因此收窄，明確再檢查一次。
  if (draft.targetOn === null) return { ok: false, errors: { targetOn: '請選擇目標日期' } }

  return {
    ok: true,
    value: {
      title,
      notes: notes.length === 0 ? null : notes,
      targetOn: draft.targetOn,
      repeatsYearly: draft.repeatsYearly,
    },
  }
}
