import type { CalendarEvent, NewCalendarEvent, RecurrenceFreq } from '../../data/repos/types'

/**
 * 日曆功能的共用型別（PROJECT.md §4.1「日曆與記事」、§8 模組邊界）。
 *
 * 這裡只放介面層自己的形狀；資料實體（CalendarEvent、Recurrence 等）
 * 一律從 data/repos/types 匯入，避免兩份定義漂移。
 */

/** 展開後的一次發生：同一個重複事件在一段範圍內可能出現多次。 */
export interface CalendarOccurrence {
  readonly event: CalendarEvent
  /** 這次發生的日期，YYYY-MM-DD */
  readonly occurrenceDate: string
}

/** 日期範圍（含頭含尾），YYYY-MM-DD。 */
export interface CalendarRange {
  readonly start: string
  readonly end: string
}

/** 表單的重複選項：'none' 代表不重複，其餘對應 RecurrenceFreq。 */
export type RecurrenceChoice = 'none' | RecurrenceFreq

/** 重複的終止方式：永不／指定日期／次數。 */
export type RecurrenceEndMode = 'never' | 'until' | 'count'

/** 表單欄位，錯誤訊息以此為鍵。 */
export type EventDraftField =
  | 'title'
  | 'notes'
  | 'startsOn'
  | 'startsAt'
  | 'endsOn'
  | 'endsAt'
  | 'recurrence'
  | 'interval'
  | 'byWeekday'
  | 'endMode'
  | 'until'
  | 'count'

/**
 * 表單的原始輸入：全部是字串，避免 TextInput 與 Date 物件互相轉換時掉資料。
 * 驗證成功後才轉成 NewCalendarEvent（見 validation.ts）。
 */
export interface EventDraft {
  readonly title: string
  readonly notes: string
  readonly startsOn: string
  readonly startsAt: string
  readonly endsOn: string
  readonly endsAt: string
  readonly recurrence: RecurrenceChoice
  /** 間隔 N（字串，驗證時轉成正整數） */
  readonly interval: string
  /** 0=週日 … 6=週六，僅每週使用 */
  readonly byWeekday: readonly number[]
  readonly endMode: RecurrenceEndMode
  readonly until: string
  readonly count: string
}

export type EventDraftErrors = Partial<Record<EventDraftField, string>>

export type EventDraftResult =
  | { readonly ok: true; readonly input: NewCalendarEvent }
  | { readonly ok: false; readonly errors: EventDraftErrors }
