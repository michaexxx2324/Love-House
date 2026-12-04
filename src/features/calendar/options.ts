import type { RecurrenceFreq } from '../../data/repos/types'
import type { RecurrenceChoice, RecurrenceEndMode } from './types'

/**
 * 表單選項與文案（PROJECT.md §4.1「建立事件」「一鍵重複」）。
 *
 * 選項值與顯示文字放在一起，EventForm 只負責排版；
 * 要調整重複規則的用語（例如「每日」改成「每天」）只改這裡。
 */

export interface ChoiceOption<T> {
  readonly value: T
  readonly label: string
}

export const RECURRENCE_OPTIONS: readonly ChoiceOption<RecurrenceChoice>[] = [
  { value: 'none', label: '不重複' },
  { value: 'daily', label: '每日' },
  { value: 'weekly', label: '每週' },
  { value: 'monthly', label: '每月' },
  { value: 'yearly', label: '每年' },
]

export const RECURRENCE_END_OPTIONS: readonly ChoiceOption<RecurrenceEndMode>[] = [
  { value: 'never', label: '永不' },
  { value: 'until', label: '指定日期' },
  { value: 'count', label: '次數' },
]

/** 週幾選項，順序是一～日（0=週日 … 6=週六）。 */
export const WEEKDAY_OPTIONS: readonly ChoiceOption<number>[] = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 0, label: '日' },
]

/** 「每 N 週」的單位字，用在間隔欄位的提示。 */
export function recurrenceUnitLabel(freq: RecurrenceFreq): string {
  switch (freq) {
    case 'daily':
      return '天'
    case 'weekly':
      return '週'
    case 'monthly':
      return '個月'
    case 'yearly':
      return '年'
  }
}
