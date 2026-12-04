import type { Countdown } from '../../data/repos/types'
import { dateKeyOfDayNumber, dayNumberOf, isValidDateKey } from './todoGrouping'

/**
 * 倒數／紀念日的計算與顯示（PROJECT.md §4.3 M4.2）。
 *
 * 為什麼是純函式：
 * - 「今天」是唯一變動輸入，傳進來才可測；
 * - 每年重複、跨年、閏年（2/29）的規則是產品決定，集中在這裡，改一次只改一處；
 * - 資料庫只存 target_on，不判斷「下一次」，避免兩部裝置各自算出不同結果。
 *
 * 規則（§4.3 M4.2 定案）：
 * - 非每年重複：目標日已過 → 已過 N 天；未到 → 還有 N 天；今天 → 就是今天。
 * - 每年重複：用原本的月／日找「下一次」（含今天）；原年份不影響。
 * - 2 月 29 日在平年以 2 月 28 日計算（生日不會消失一年）。
 */

const DAY_MS = 86_400_000

export type CountdownKind = 'today' | 'upcoming' | 'elapsed'

export interface CountdownTiming {
  readonly kind: CountdownKind
  /** today = 0；upcoming = 還有幾天（> 0）；elapsed = 已過幾天（> 0）。 */
  readonly days: number
  /** 這次計算對應的日期：每年重複＝下一次（可能是今天），否則＝原 target_on。 */
  readonly occurrenceOn: string
}

export type CountdownGroupKey = 'upcoming' | 'elapsed'

export const COUNTDOWN_GROUP_TITLES: Readonly<Record<CountdownGroupKey, string>> = {
  upcoming: '即將到來',
  elapsed: '已過',
}

export interface CountdownItem {
  readonly countdown: Countdown
  readonly timing: CountdownTiming
}

export interface CountdownGroup {
  readonly group: CountdownGroupKey
  readonly title: string
  readonly items: readonly CountdownItem[]
}

interface DateParts {
  readonly year: number
  readonly month: number
  readonly day: number
}

function parseDateParts(value: string): DateParts | null {
  if (!isValidDateKey(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null
  return { year, month, day }
}

function isLeapYear(year: number): boolean {
  return new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1
}

/**
 * 某年某月某日的實際日期；2 月 29 日遇到平年時退回 2 月 28 日。
 * 其他日期（1..31）由 target_on 的 date 型別保證存在。
 */
function occurrenceKeyOf(year: number, month: number, day: number): string {
  if (month === 2 && day === 29 && !isLeapYear(year)) {
    return dateKeyOfDayNumber(Date.UTC(year, 1, 28) / DAY_MS)
  }
  return dateKeyOfDayNumber(Date.UTC(year, month - 1, day) / DAY_MS)
}

/**
 * 每年重複的「下一次」日期（含今天）。
 *
 * 2 月 29 日的原始目標在平年會落在 2 月 28 日；若今天就是 2 月 28 日，
 * 這一年算「就是今天」，不會再等到下一年。
 */
export function nextYearlyOccurrenceOn(targetOn: string, todayKey: string): string | null {
  const target = parseDateParts(targetOn)
  const today = parseDateParts(todayKey)
  if (!target || !today) return null

  const todayDay = dayNumberOf(todayKey)

  let candidate = occurrenceKeyOf(today.year, target.month, target.day)
  if (dayNumberOf(candidate) < todayDay) {
    candidate = occurrenceKeyOf(today.year + 1, target.month, target.day)
  }
  return candidate
}

/** 單一倒數的狀態；日期壞掉（只可能是壞資料）回 null，由呼叫方略過。 */
export function countdownTiming(
  countdown: Countdown,
  todayKey: string,
): CountdownTiming | null {
  if (!isValidDateKey(todayKey)) return null
  if (countdown.repeatsYearly) {
    const occurrenceOn = nextYearlyOccurrenceOn(countdown.targetOn, todayKey)
    if (occurrenceOn === null) return null

    const days = dayNumberOf(occurrenceOn) - dayNumberOf(todayKey)
    return {
      kind: days === 0 ? 'today' : 'upcoming',
      days,
      occurrenceOn,
    }
  }

  if (!parseDateParts(countdown.targetOn)) return null

  const diff = dayNumberOf(countdown.targetOn) - dayNumberOf(todayKey)
  if (diff > 0) {
    return { kind: 'upcoming', days: diff, occurrenceOn: countdown.targetOn }
  }
  if (diff === 0) {
    return { kind: 'today', days: 0, occurrenceOn: countdown.targetOn }
  }
  return { kind: 'elapsed', days: -diff, occurrenceOn: countdown.targetOn }
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/**
 * 分兩組：即將到來（由近到遠，今天最前）／已過（最近過的先）。
 * 日期壞掉的資料不顯示（資料庫 date 型別不應發生；防禦性略過）。
 */
export function groupCountdowns(
  countdowns: readonly Countdown[],
  todayKey: string,
): readonly CountdownGroup[] {
  const upcoming: CountdownItem[] = []
  const elapsed: CountdownItem[] = []

  for (const countdown of countdowns) {
    const timing = countdownTiming(countdown, todayKey)
    if (timing === null) continue
    const item: CountdownItem = { countdown, timing }
    if (timing.kind === 'elapsed') elapsed.push(item)
    else upcoming.push(item)
  }

  upcoming.sort(
    (a, b) =>
      a.timing.days - b.timing.days ||
      compareStrings(a.countdown.title, b.countdown.title) ||
      compareStrings(a.countdown.id, b.countdown.id),
  )
  elapsed.sort(
    (a, b) =>
      a.timing.days - b.timing.days ||
      compareStrings(a.countdown.title, b.countdown.title) ||
      compareStrings(a.countdown.id, b.countdown.id),
  )

  const groups: CountdownGroup[] = []
  if (upcoming.length > 0) {
    groups.push({ group: 'upcoming', title: COUNTDOWN_GROUP_TITLES.upcoming, items: upcoming })
  }
  if (elapsed.length > 0) {
    groups.push({ group: 'elapsed', title: COUNTDOWN_GROUP_TITLES.elapsed, items: elapsed })
  }
  return groups
}

// ---------------------------------------------------------------------------
// 顯示用文字
// ---------------------------------------------------------------------------

/** 「就是今天」「還有 N 天」「已過 N 天」。 */
export function formatCountdownSummary(timing: CountdownTiming): string {
  if (timing.kind === 'today') return '就是今天'
  if (timing.kind === 'upcoming') return `還有 ${timing.days} 天`
  return `已過 ${timing.days} 天`
}

/**
 * 目標日的說明文字：
 *   每年重複 → 每年 5月20日
 *   非每年重複、同一年 → 12月25日
 *   非每年重複、不同年 → 2027年1月1日
 */
export function formatCountdownTarget(countdown: Countdown, todayKey: string): string {
  const target = parseDateParts(countdown.targetOn)
  if (!target) return countdown.targetOn

  if (countdown.repeatsYearly) {
    return `每年 ${target.month}月${target.day}日`
  }

  const today = parseDateParts(todayKey)
  if (today && today.year === target.year) {
    return `${target.month}月${target.day}日`
  }
  return `${target.year}年${target.month}月${target.day}日`
}

/** 每年重複時的「下一次」年份提示（例如 2027年）；非每年或壞資料回 null。 */
export function formatOccurrenceYear(
  countdown: Countdown,
  timing: CountdownTiming,
): string | null {
  if (!countdown.repeatsYearly) return null
  const parts = parseDateParts(timing.occurrenceOn)
  if (!parts) return null
  return `${parts.year}年`
}
