import { dateKeyParts, weekdayOfDateKey } from './monthGrid'
import type { CalendarOccurrence } from './types'

/**
 * 日期與時間的顯示格式（PROJECT.md §4.1、§8 架構紀律 4、N6 介面文字集中）。
 *
 * 所有中文日期／時間字串集中在這裡，JSX 不自己拼字串：
 * 之後要改格式（加年份、換分隔符、改「週四」寫法）只動這一個檔案。
 */

/** 0=週日 … 6=週六 */
const WEEKDAY_LONG = ['週日', '週一', '週二', '週三', '週四', '週五', '週六']
const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六']

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * 今天的日期（YYYY-MM-DD）。
 *
 * 這是本功能的唯一例外：日曆的「今天」本來就是裝置本地日期，
 * 所以用 Date 的本地欄位讀取，不做加減運算（加減一律用 lib/recurrence）。
 */
export function todayDateKey(now: Date = new Date()): string {
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

/** 「2026 年 12 月」 */
export function formatMonthTitle(year: number, monthIndex: number): string {
  return `${year} 年 ${monthIndex + 1} 月`
}

export function weekdayLabel(weekday: number): string {
  return WEEKDAY_LONG[((weekday % 7) + 7) % 7]
}

/** 月視圖的週幾標題列，依週起始日輪轉（預設週一開頭）。 */
export function weekdayHeaderLabels(weekStartsOn = 1): readonly string[] {
  return Array.from({ length: 7 }, (_, index) => WEEKDAY_SHORT[(weekStartsOn + index) % 7])
}

/** 「12 月 3 日（週四）」 */
export function formatDayHeading(dateKey: string): string {
  const { monthIndex, day } = dateKeyParts(dateKey)
  return `${monthIndex + 1} 月 ${day} 日（${weekdayLabel(weekdayOfDateKey(dateKey))}）`
}

/** 「2026 年 12 月 3 日（週四）」 */
export function formatFullDate(dateKey: string): string {
  const { year } = dateKeyParts(dateKey)
  return `${year} 年 ${formatDayHeading(dateKey)}`
}

/** 「沒有行程」／「3 個行程」 */
export function formatEventCount(count: number): string {
  return count === 0 ? '沒有行程' : `${count} 個行程`
}

/**
 * 事件在「那一天」要顯示的時間。
 * - 全日事件 → 全日
 * - 起始日 → 09:30 或 09:30–11:00
 * - 跨日的中間日 → 續
 * - 跨日的最後一天 → 至 18:00
 */
export function formatOccurrenceTime(occurrence: CalendarOccurrence): string {
  const { event, occurrenceDate } = occurrence

  if (event.allDay || event.startsAt === null) return '全日'

  if (occurrenceDate === event.startsOn) {
    const endsSameDay = event.endsOn === null || event.endsOn === event.startsOn
    if (event.endsAt !== null && endsSameDay) {
      return `${event.startsAt}–${event.endsAt}`
    }
    return event.startsAt
  }

  if (event.endsOn === occurrenceDate && event.endsAt !== null) {
    return `至 ${event.endsAt}`
  }

  return '續'
}

/** 備註摘要：壓成一行、太長截斷；空內容回傳 null。 */
export function notesSummary(notes: string | null, maxLength = 40): string | null {
  if (notes === null) return null

  const compact = notes.replace(/\s+/g, ' ').trim()
  if (compact.length === 0) return null

  return compact.length > maxLength ? `${compact.slice(0, maxLength)}…` : compact
}
