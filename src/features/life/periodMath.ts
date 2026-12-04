import { addDays, dayNumberOf, isValidDateKey } from './todoGrouping'

/**
 * 經期週期估算（PROJECT.md §4.3 M4.3）。
 *
 * 這是**簡單估算**，不是醫療模型：
 * - 週期長度＝最近最多 3 次「開始日間隔」的平均，限制 21–45 天；
 *   不足一次間隔（即少於 2 次記錄）時用預設 28 天。
 * - 預計下次＝最後一次開始日 + 週期長度。
 * - 易孕期＝預計下次經期前 19～13 天（排卵日約前 14 天，前後緩衝）。
 *   介面必須明寫「估算」與「不能當避孕或健康判斷依據」。
 *
 * 為什麼是純函式：
 * - 「今天」是唯一變動輸入，傳進來才可測；
 * - 公式改一次只改這裡，資料庫只存原始的 started_on；
 * - 兩部裝置不會各自算出不同結果（同一天、同一批資料 → 同一答案）。
 */

export const DEFAULT_CYCLE_DAYS = 28
export const MIN_CYCLE_DAYS = 21
export const MAX_CYCLE_DAYS = 45
/** 間隔小於 15 或大於 60 天視為「漏記」或資料異常，不納入平均。 */
const MIN_INTERVAL_DAYS = 15
const MAX_INTERVAL_DAYS = 60
/** 取最近 N 次間隔平均。 */
const RECENT_INTERVAL_COUNT = 3
/** 易孕期＝預計下次經期前 19～13 天（含頭尾）。 */
const FERTILE_FROM_OFFSET = 19
const FERTILE_TO_OFFSET = 13

export interface PeriodSummary {
  /** 最後一次（<= 今天）經期開始日。 */
  readonly lastStartOn: string
  readonly cycleLengthDays: number
  /** 週期第幾天：開始日當天＝第 1 天。 */
  readonly cycleDay: number
  /** 'averaged'＝由最近間隔推算；'default'＝不足資料，用預設值。 */
  readonly cycleSource: 'averaged' | 'default'
  /** 納入平均的間隔數（0 表示用預設值）。 */
  readonly intervalCount: number
  readonly nextStartOn: string
  /** 距離預計下次：0＝今天、>0＝還有幾天、<0＝已過幾天。 */
  readonly daysUntilNext: number
  readonly fertileFromOn: string
  readonly fertileToOn: string
}

/**
 * 可用於估算的開始日：只留合法、不是未來、去重後由舊到新。
 * 未來日期仍會出現在列表（使用者可能預先記），但不參與預測。
 */
export function usablePeriodStarts(
  starts: readonly string[],
  todayKey: string,
): readonly string[] {
  if (!isValidDateKey(todayKey)) return []
  const todayDay = dayNumberOf(todayKey)

  const unique = new Set<string>()
  for (const start of starts) {
    if (!isValidDateKey(start)) continue
    if (dayNumberOf(start) > todayDay) continue
    unique.add(start)
  }

  return [...unique].sort((a, b) => dayNumberOf(a) - dayNumberOf(b))
}

export interface CycleLengthEstimate {
  readonly days: number
  readonly source: 'averaged' | 'default'
  readonly intervalCount: number
}

/** 由（已排序的）開始日推算週期長度；不足資料回傳預設 28 天。 */
export function estimateCycleDays(
  sortedStarts: readonly string[],
): CycleLengthEstimate {
  const intervals: number[] = []
  for (let index = 1; index < sortedStarts.length; index += 1) {
    const previous = sortedStarts[index - 1]
    const current = sortedStarts[index]
    if (previous === undefined || current === undefined) continue
    const diff = dayNumberOf(current) - dayNumberOf(previous)
    if (diff >= MIN_INTERVAL_DAYS && diff <= MAX_INTERVAL_DAYS) intervals.push(diff)
  }

  const recent = intervals.slice(-RECENT_INTERVAL_COUNT)
  if (recent.length === 0) {
    return { days: DEFAULT_CYCLE_DAYS, source: 'default', intervalCount: 0 }
  }

  const mean = recent.reduce((sum, value) => sum + value, 0) / recent.length
  const clamped = Math.min(MAX_CYCLE_DAYS, Math.max(MIN_CYCLE_DAYS, Math.round(mean)))
  return { days: clamped, source: 'averaged', intervalCount: recent.length }
}

/**
 * 週期摘要；沒有任何「今天之前」的記錄時回 null（畫面顯示空狀態）。
 * 壞日期或未來日期不會讓函式拋錯。
 */
export function summarisePeriod(
  starts: readonly string[],
  todayKey: string,
): PeriodSummary | null {
  const usable = usablePeriodStarts(starts, todayKey)
  const lastStartOn = usable[usable.length - 1]
  if (lastStartOn === undefined) return null

  const estimate = estimateCycleDays(usable)
  const cycleDay = dayNumberOf(todayKey) - dayNumberOf(lastStartOn) + 1
  const nextStartOn = addDays(lastStartOn, estimate.days)

  return {
    lastStartOn,
    cycleLengthDays: estimate.days,
    cycleDay,
    cycleSource: estimate.source,
    intervalCount: estimate.intervalCount,
    nextStartOn,
    daysUntilNext: dayNumberOf(nextStartOn) - dayNumberOf(todayKey),
    fertileFromOn: addDays(nextStartOn, -FERTILE_FROM_OFFSET),
    fertileToOn: addDays(nextStartOn, -FERTILE_TO_OFFSET),
  }
}

// ---------------------------------------------------------------------------
// 顯示用文字（測試涵蓋跨月、遲到）
// ---------------------------------------------------------------------------

/** 2026-12-25 → 12月25日 */
export function formatMonthDay(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return dateKey
  const [, month, day] = dateKey.split('-').map(Number)
  return `${month}月${day}日`
}

/** 今天／還有 N 天／已過 N 天 */
export function formatDaysUntil(days: number): string {
  if (days === 0) return '今天'
  if (days > 0) return `還有 ${days} 天`
  return `已過 ${-days} 天`
}

/** 週期長度的來源說明，給畫面當 caption。 */
export function formatCycleSource(summary: PeriodSummary): string {
  if (summary.cycleSource === 'default') {
    return `以預設 ${DEFAULT_CYCLE_DAYS} 天估算（記錄 2 次或以上後會自動改用平均）`
  }
  return `以最近 ${summary.intervalCount} 次平均 ${summary.cycleLengthDays} 天估算`
}

/** 易孕期的顯示文字：12月6日–12月12日（估算） */
export function formatFertileWindow(summary: PeriodSummary): string {
  return `${formatMonthDay(summary.fertileFromOn)}–${formatMonthDay(summary.fertileToOn)}（估算）`
}
