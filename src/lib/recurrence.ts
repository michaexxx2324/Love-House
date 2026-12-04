/**
 * 日曆重複規則（PROJECT.md §4.1、§7）。
 *
 * 刻意只用「日期字串」（YYYY-MM-DD）運算，不用 Date 物件：
 * 時區與 DST 是這類功能最常見的 bug 來源。事件的時間（幾點）由呼叫方
 * 另外與日期組合，這裡只負責「哪幾天會發生」。
 *
 * 支援：
 * - 每日／每週／每月／每年
 * - 每隔 N 個週期
 * - 每週可指定多個星期（例如一、三、五）
 * - 截止日期（含當日）或次數上限
 */

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface Recurrence {
  readonly freq: RecurrenceFreq
  /** 每 N 個週期，必須 >= 1 */
  readonly interval: number
  /** 0=週日 … 6=週六；僅 weekly 使用，未給則沿用起始日的星期 */
  readonly byWeekday?: readonly number[]
  /** 截止日期（含），YYYY-MM-DD；與 count 二選一 */
  readonly until?: string | null
  /** 總次數上限（從起始日算起）；與 until 二選一 */
  readonly count?: number | null
}

export interface ExpandParams {
  /** 系列第一天的日期，YYYY-MM-DD */
  readonly startDate: string
  readonly rule: Recurrence
  /** 查詢範圍（含） */
  readonly rangeStart: string
  readonly rangeEnd: string
  /** 安全上限，預設 2000；防止無限規則吃掉記憶體 */
  readonly maxOccurrences?: number
}

const MS_PER_DAY = 86_400_000
const DEFAULT_MAX_OCCURRENCES = 2000

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

export function isDateKey(value: string): boolean {
  const m = DATE_KEY.exec(value)
  if (!m) return false
  const [, y, mo, d] = m
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)))
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(mo) - 1 && date.getUTCDate() === Number(d)
}

/** YYYY-MM-DD → 自 1970-01-01 起的天數（純整數運算，不受本機時區影響）。 */
export function dateKeyToDayNumber(key: string): number {
  const m = DATE_KEY.exec(key)
  if (!m) throw new Error(`Invalid date key: ${key}`)
  const [, y, mo, d] = m
  return Date.UTC(Number(y), Number(mo) - 1, Number(d)) / MS_PER_DAY
}

/** 天數 → YYYY-MM-DD。 */
export function dayNumberToDateKey(dayNumber: number): string {
  const date = new Date(dayNumber * MS_PER_DAY)
  const y = String(date.getUTCFullYear()).padStart(4, '0')
  const mo = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${mo}-${d}`
}

/** 0=週日 … 6=週六 */
export function weekdayOfDayNumber(dayNumber: number): number {
  // 1970-01-01 是週四（4）
  return (((dayNumber + 4) % 7) + 7) % 7
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

function partsOf(key: string): { year: number; monthIndex: number; day: number } {
  const m = DATE_KEY.exec(key)
  if (!m) throw new Error(`Invalid date key: ${key}`)
  return { year: Number(m[1]), monthIndex: Number(m[2]) - 1, day: Number(m[3]) }
}

function keyOf(year: number, monthIndex: number, day: number): string {
  const y = String(year).padStart(4, '0')
  const mo = String(monthIndex + 1).padStart(2, '0')
  const d = String(day).padStart(2, '0')
  return `${y}-${mo}-${d}`
}

function clampDay(year: number, monthIndex: number, day: number): number {
  return Math.min(day, daysInMonth(year, monthIndex))
}

function normaliseInterval(interval: number): number {
  if (!Number.isInteger(interval) || interval < 1) {
    throw new Error(`interval must be a positive integer, got ${interval}`)
  }
  return interval
}

/**
 * 展開出範圍內的發生日期（升序、去重）。
 *
 * 規則語意：
 * - monthly：起始日 31 號遇到只有 30 天的月份，會夾到該月最後一天（與多數日曆一致）。
 * - yearly：2 月 29 日在非閏年夾到 2 月 28 日。
 * - until 為「含當日」；count 由系列起始日開始計算，不受查詢範圍影響。
 */
export function expandOccurrences({
  startDate,
  rule,
  rangeStart,
  rangeEnd,
  maxOccurrences = DEFAULT_MAX_OCCURRENCES,
}: ExpandParams): string[] {
  if (!isDateKey(startDate) || !isDateKey(rangeStart) || !isDateKey(rangeEnd)) {
    throw new Error('startDate / rangeStart / rangeEnd must be YYYY-MM-DD')
  }
  const interval = normaliseInterval(rule.interval)
  if (rule.count != null && (!Number.isInteger(rule.count) || rule.count < 1)) {
    throw new Error(`count must be a positive integer, got ${rule.count}`)
  }
  if (rule.until != null && !isDateKey(rule.until)) {
    throw new Error(`until must be YYYY-MM-DD, got ${rule.until}`)
  }

  const rangeStartDay = dateKeyToDayNumber(rangeStart)
  const rangeEndDay = dateKeyToDayNumber(rangeEnd)
  if (rangeEndDay < rangeStartDay) return []

  const start = partsOf(startDate)
  const startDay = dateKeyToDayNumber(startDate)
  const untilDay = rule.until ? dateKeyToDayNumber(rule.until) : null
  const countLimit = rule.count ?? null

  const out: string[] = []
  const seen = new Set<string>()
  let produced = 0
  let guard = 0

  const emit = (key: string, dayNumber: number): boolean => {
    if (untilDay != null && dayNumber > untilDay) return false
    if (countLimit != null && produced >= countLimit) return false
    produced += 1
    if (dayNumber >= rangeStartDay && dayNumber <= rangeEndDay && !seen.has(key)) {
      seen.add(key)
      out.push(key)
    }
    return true
  }

  const weeklyDays = (): number[] => {
    const list = rule.byWeekday && rule.byWeekday.length > 0 ? rule.byWeekday : [weekdayOfDayNumber(startDay)]
    return [...new Set(list)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b)
  }

  if (rule.freq === 'weekly') {
    const days = weeklyDays()
    if (days.length === 0) throw new Error('byWeekday has no valid weekday')

    // 對齊到起始日所在那一週的週日，才能正確套用 interval。
    const weekStart = startDay - weekdayOfDayNumber(startDay)
    let index = 0

    while (index < 20_000) {
      const base = weekStart + index * interval * 7
      if (base > rangeEndDay) break

      let stop = false
      for (const weekday of days) {
        const dayNumber = base + weekday
        if (dayNumber < startDay) continue
        if (dayNumber > rangeEndDay) {
          stop = true
          break
        }
        if (untilDay != null && dayNumber > untilDay) {
          stop = true
          break
        }
        if (countLimit != null && produced >= countLimit) {
          stop = true
          break
        }
        if (!emit(dayNumberToDateKey(dayNumber), dayNumber)) {
          stop = true
          break
        }
      }

      if (stop) break
      index += 1
    }
    return out
  }

  let step = 0
  while (guard++ < 20_000) {
    let dayNumber: number
    if (rule.freq === 'daily') {
      dayNumber = startDay + step * interval
    } else if (rule.freq === 'monthly') {
      const totalMonths = start.monthIndex + step * interval
      const year = start.year + Math.floor(totalMonths / 12)
      const monthIndex = ((totalMonths % 12) + 12) % 12
      dayNumber = dateKeyToDayNumber(keyOf(year, monthIndex, clampDay(year, monthIndex, start.day)))
    } else {
      const year = start.year + step * interval
      const monthIndex = start.monthIndex
      dayNumber = dateKeyToDayNumber(keyOf(year, monthIndex, clampDay(year, monthIndex, start.day)))
    }

    if (dayNumber > rangeEndDay) break
    if (untilDay != null && dayNumber > untilDay) break
    if (countLimit != null && produced >= countLimit) break

    if (!emit(dayNumberToDateKey(dayNumber), dayNumber)) break
    if (out.length >= maxOccurrences) break
    step += 1
  }

  return out
}
