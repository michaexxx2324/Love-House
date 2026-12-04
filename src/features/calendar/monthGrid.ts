import {
  dateKeyToDayNumber,
  dayNumberToDateKey,
  isDateKey,
  weekdayOfDayNumber,
} from '../../lib/recurrence'

/**
 * 月視圖的日期格線（PROJECT.md §4.1「日曆與記事」、§8 架構紀律 4）。
 *
 * 全部用 src/lib/recurrence.ts 的日期整數運算，不碰 Date 的本機時區 ——
 * 月曆最常見的 bug 就是「跨月／跨時區差一天」。
 * 純函式、無 React、無資料存取，可單獨測試。
 */

export const DAYS_PER_WEEK = 7
/** 固定 6 列，避免不同月份高度跳動。 */
export const MONTH_GRID_ROWS = 6
export const MONTH_GRID_DAYS = DAYS_PER_WEEK * MONTH_GRID_ROWS

export interface MonthGridRange {
  readonly start: string
  readonly end: string
}

export interface DateKeyParts {
  readonly year: number
  readonly monthIndex: number
  readonly day: number
}

export interface YearMonth {
  readonly year: number
  readonly monthIndex: number
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function assertMonth(year: number, monthIndex: number): void {
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new Error(`year 必須是 1–9999 的整數，收到 ${year}`)
  }
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    throw new Error(`monthIndex 必須是 0–11 的整數，收到 ${monthIndex}`)
  }
}

function assertWeekStartsOn(weekStartsOn: number): void {
  if (!Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6) {
    throw new Error(`weekStartsOn 必須是 0–6 的整數，收到 ${weekStartsOn}`)
  }
}

/** 組成日期字串（不做 Date 運算，只補零）。 */
export function dateKeyOf(year: number, monthIndex: number, day: number): string {
  assertMonth(year, monthIndex)
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error(`day 不合法：${day}`)
  }
  return `${String(year).padStart(4, '0')}-${pad2(monthIndex + 1)}-${pad2(day)}`
}

export function startOfMonthKey(year: number, monthIndex: number): string {
  return dateKeyOf(year, monthIndex, 1)
}

/** 解析日期字串；不合法就丟錯（呼叫端應先驗證）。 */
export function dateKeyParts(key: string): DateKeyParts {
  const match = DATE_KEY.exec(key)
  if (match === null || !isDateKey(key)) {
    throw new Error(`不是有效的日期字串（YYYY-MM-DD）：${key}`)
  }
  return {
    year: Number(match[1]),
    monthIndex: Number(match[2]) - 1,
    day: Number(match[3]),
  }
}

export function dayOfMonth(key: string): number {
  return dateKeyParts(key).day
}

export function isSameMonth(key: string, year: number, monthIndex: number): boolean {
  const parts = dateKeyParts(key)
  return parts.year === year && parts.monthIndex === monthIndex
}

/** 0=週日 … 6=週六 */
export function weekdayOfDateKey(key: string): number {
  return weekdayOfDayNumber(dateKeyToDayNumber(key))
}

function firstDayNumber(year: number, monthIndex: number): number {
  return dateKeyToDayNumber(dateKeyOf(year, monthIndex, 1))
}

/** 格線第一天（可能是上個月的補白）的天數序號。 */
function gridStartDayNumber(year: number, monthIndex: number, weekStartsOn: number): number {
  const first = firstDayNumber(year, monthIndex)
  const offset = (weekdayOfDayNumber(first) - weekStartsOn + DAYS_PER_WEEK) % DAYS_PER_WEEK
  return first - offset
}

/**
 * 建立 6×7 的月曆格線（含前後補白）。
 *
 * @param year 西元年
 * @param monthIndex 0=一月 … 11=十二月
 * @param weekStartsOn 0=週日 … 6=週六，預設 1（週一開頭，PROJECT.md §4.1）
 * @returns 6 列，每列 7 個 YYYY-MM-DD；補白日期屬於相鄰月份但仍可顯示事件。
 */
export function buildMonthGrid(
  year: number,
  monthIndex: number,
  weekStartsOn = 1,
): readonly (readonly string[])[] {
  assertMonth(year, monthIndex)
  assertWeekStartsOn(weekStartsOn)

  const gridStart = gridStartDayNumber(year, monthIndex, weekStartsOn)
  const rows: string[][] = []

  for (let row = 0; row < MONTH_GRID_ROWS; row += 1) {
    const cells: string[] = []
    for (let column = 0; column < DAYS_PER_WEEK; column += 1) {
      cells.push(dayNumberToDateKey(gridStart + row * DAYS_PER_WEEK + column))
    }
    rows.push(cells)
  }

  return rows
}

/** 展平成 42 個日期字串（由上而下、由左至右），方便需要單層列表的呼叫端。 */
export function flattenMonthGrid(grid: readonly (readonly string[])[]): readonly string[] {
  return grid.flat()
}

/** 整個格線涵蓋的日期範圍（含補白），給資料查詢與事件展開用。 */
export function monthGridRange(
  year: number,
  monthIndex: number,
  weekStartsOn = 1,
): MonthGridRange {
  assertMonth(year, monthIndex)
  assertWeekStartsOn(weekStartsOn)

  const gridStart = gridStartDayNumber(year, monthIndex, weekStartsOn)
  return {
    start: dayNumberToDateKey(gridStart),
    end: dayNumberToDateKey(gridStart + MONTH_GRID_DAYS - 1),
  }
}

/** 加減月份，正確跨年（例：2026-01 往前一個月 → 2025-12）。 */
export function shiftMonth(year: number, monthIndex: number, delta: number): YearMonth {
  assertMonth(year, monthIndex)
  if (!Number.isInteger(delta)) {
    throw new Error(`delta 必須是整數，收到 ${delta}`)
  }

  const total = year * 12 + monthIndex + delta
  const nextYear = Math.floor(total / 12)
  const nextMonthIndex = ((total % 12) + 12) % 12

  if (nextYear < 1 || nextYear > 9999) {
    throw new Error(`超出可表示的年份範圍：${nextYear}`)
  }

  return { year: nextYear, monthIndex: nextMonthIndex }
}

/**
 * 依日期鍵分組，保留原本的插入順序。
 * 給「日期 → 事件陣列」的 UI 直接查表用。
 */
export function groupByDate<T>(
  items: readonly T[],
  getDateKey: (item: T) => string,
): ReadonlyMap<string, readonly T[]> {
  const grouped = new Map<string, T[]>()

  for (const item of items) {
    const key = getDateKey(item)
    const bucket = grouped.get(key)
    if (bucket === undefined) {
      grouped.set(key, [item])
    } else {
      bucket.push(item)
    }
  }

  return grouped
}
