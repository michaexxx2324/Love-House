import type { NewIntimacyLog, NewPeriodLog } from '../../data/repos/types'
import { dayNumberOf, isValidDateKey } from './todoGrouping'

/**
 * 經期／親密表單的驗證（PROJECT.md §4.3 M4.3）。
 *
 * 規則：
 * - 日期必填、必須是真實日期、**不可晚於今天**（記錄的都是已發生的事）。
 * - 備註上限 2000 字（與資料庫 check 一致）。
 * - 心情只接受介面提供的固定選項或「不填」，避免自由輸入造成統計與顯示混亂。
 */

export const PERIOD_NOTE_MAX_LENGTH = 2000
export const INTIMACY_NOTE_MAX_LENGTH = 2000

/** 心情選項：刻意用固定清單（資料庫只存短文字，不用 enum）。 */
export const INTIMACY_MOODS = ['甜蜜', '開心', '一般', '累'] as const
export type IntimacyMood = (typeof INTIMACY_MOODS)[number]

export function isIntimacyMood(value: string): value is IntimacyMood {
  return (INTIMACY_MOODS as readonly string[]).includes(value)
}

function notInFuture(dateKey: string, todayKey: string): boolean {
  if (!isValidDateKey(todayKey)) return true
  return dayNumberOf(dateKey) <= dayNumberOf(todayKey)
}

// ---------------------------------------------------------------------------
// 經期
// ---------------------------------------------------------------------------

export interface PeriodDraft {
  /** null＝尚未選日期（送出時必填） */
  readonly startedOn: string | null
  readonly note: string
}

export interface PeriodDraftErrors {
  readonly startedOn?: string
  readonly note?: string
}

export type PeriodDraftResult =
  | { readonly ok: true; readonly value: NewPeriodLog }
  | { readonly ok: false; readonly errors: PeriodDraftErrors }

export function emptyPeriodDraft(todayKey: string): PeriodDraft {
  return { startedOn: todayKey, note: '' }
}

export function validatePeriodDraft(
  draft: PeriodDraft,
  todayKey: string,
): PeriodDraftResult {
  const note = draft.note.trim()
  const errors: { startedOn?: string; note?: string } = {}

  if (draft.startedOn === null) {
    errors.startedOn = '請選擇開始日'
  } else if (!isValidDateKey(draft.startedOn)) {
    errors.startedOn = '日期格式不正確（應為 YYYY-MM-DD）'
  } else if (!notInFuture(draft.startedOn, todayKey)) {
    errors.startedOn = '開始日不可晚於今天'
  }

  if (note.length > PERIOD_NOTE_MAX_LENGTH) {
    errors.note = `備註不可超過 ${PERIOD_NOTE_MAX_LENGTH} 字`
  }

  if (errors.startedOn !== undefined || errors.note !== undefined) {
    return { ok: false, errors }
  }
  if (draft.startedOn === null) {
    return { ok: false, errors: { startedOn: '請選擇開始日' } }
  }

  return {
    ok: true,
    value: { startedOn: draft.startedOn, note: note.length === 0 ? null : note },
  }
}

// ---------------------------------------------------------------------------
// 親密
// ---------------------------------------------------------------------------

export interface IntimacyDraft {
  /** null＝尚未選日期（送出時必填） */
  readonly occurredOn: string | null
  /** null＝不填心情 */
  readonly mood: string | null
  readonly note: string
}

export interface IntimacyDraftErrors {
  readonly occurredOn?: string
  readonly mood?: string
  readonly note?: string
}

export type IntimacyDraftResult =
  | { readonly ok: true; readonly value: NewIntimacyLog }
  | { readonly ok: false; readonly errors: IntimacyDraftErrors }

export function emptyIntimacyDraft(todayKey: string): IntimacyDraft {
  return { occurredOn: todayKey, mood: null, note: '' }
}

export function validateIntimacyDraft(
  draft: IntimacyDraft,
  todayKey: string,
): IntimacyDraftResult {
  const note = draft.note.trim()
  const errors: { occurredOn?: string; mood?: string; note?: string } = {}

  if (draft.occurredOn === null) {
    errors.occurredOn = '請選擇日期'
  } else if (!isValidDateKey(draft.occurredOn)) {
    errors.occurredOn = '日期格式不正確（應為 YYYY-MM-DD）'
  } else if (!notInFuture(draft.occurredOn, todayKey)) {
    errors.occurredOn = '日期不可晚於今天'
  }

  if (draft.mood !== null && !isIntimacyMood(draft.mood)) {
    errors.mood = '心情選項不正確'
  }

  if (note.length > INTIMACY_NOTE_MAX_LENGTH) {
    errors.note = `備註不可超過 ${INTIMACY_NOTE_MAX_LENGTH} 字`
  }

  if (
    errors.occurredOn !== undefined ||
    errors.mood !== undefined ||
    errors.note !== undefined
  ) {
    return { ok: false, errors }
  }
  if (draft.occurredOn === null) {
    return { ok: false, errors: { occurredOn: '請選擇日期' } }
  }

  return {
    ok: true,
    value: {
      occurredOn: draft.occurredOn,
      mood: draft.mood,
      note: note.length === 0 ? null : note,
    },
  }
}
