import { todayDateKey } from './format'
import type { SelectOption } from './types'

/**
 * 匯出交易紀錄的日期範圍（M3.3 匯出，2026-12-03）。
 *
 * 為什麼獨立成純函式檔：
 * - 日期範圍是「使用者選了什麼」與「SQL 要查哪一段」之間唯一的轉換點，
 *   也是最容易出錯的地方（月底天數、跨年、閏年、from > to）。
 * - 全部只做字串運算與 UTC 日曆計算，不碰時區、不碰 Date.now()，
 *   所以可以直接單元測試（見 exportRange.test.ts）。
 *
 * 硬性約定：
 * - 日期一律 YYYY-MM-DD。
 * - 「全部」＝ 1970-01-01 ～ 2999-12-31（與 useLocalLedger 的 ALL_TIME 相同語意），
 *   這是契約指定的寬鬆區間，不是真的西元前後。
 * - 「本月」＝ 本月 1 號 ～ **今天**（不是月底）：預設範圍就是這個，
 *   使用者要整月可以按「今年」或自己調「到」。
 */

export interface DateRange {
  readonly from: string
  /** YYYY-MM-DD；含當天 */
  readonly to: string
}

/** 「全部」的日期區間；語意上等於不設限（契約沒有 listAll）。 */
export const ALL_TIME_RANGE: DateRange = { from: '1970-01-01', to: '2999-12-31' }

export type ExportRangePreset = 'thisMonth' | 'lastMonth' | 'thisYear' | 'all'

/** 快速選項 chips；順序即畫面順序。 */
export const EXPORT_RANGE_OPTIONS: readonly SelectOption<ExportRangePreset>[] = [
  { label: '本月', value: 'thisMonth' },
  { label: '上月', value: 'lastMonth' },
  { label: '今年', value: 'thisYear' },
  { label: '全部', value: 'all' },
]

interface DateParts {
  readonly year: number
  readonly month: number
  readonly day: number
}

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 該年該月有幾天（month 為 1–12）；用 UTC 日曆，避免本地時區把日期推前後一天。 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** 解析並驗證 YYYY-MM-DD；格式或日曆不合法一律回 null（不猜、不默默補值）。 */
export function parseDateKey(dateKey: string): DateParts | null {
  const match = DATE_KEY_PATTERN.exec(dateKey)
  if (match === null) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (year < 1 || month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null

  return { year, month, day }
}

/** YYYY-MM → 該月第一天的最後一天（不依賴時區）。 */
export function rangeOfMonthKey(monthKey: string): DateRange | null {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (match === null) return null

  const year = Number(match[1])
  const month = Number(match[2])
  if (!Number.isInteger(year) || !Number.isInteger(month) || year < 1) return null
  if (month < 1 || month > 12) return null

  const lastDay = daysInMonth(year, month)
  return {
    from: `${String(year).padStart(4, '0')}-${pad2(month)}-01`,
    to: `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(lastDay)}`,
  }
}

/** 本月 1 號 ～ 今天（預設範圍）。todayKey 不合法時回 null，由呼叫方擋掉。 */
export function currentMonthToDateRange(todayKey: string): DateRange | null {
  const parts = parseDateKey(todayKey)
  if (parts === null) return null
  return {
    from: `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-01`,
    to: todayKey,
  }
}

/** 上一個完整月（跨年自動處理：2026-01 → 2025-12）。 */
export function previousMonthRange(todayKey: string): DateRange | null {
  const parts = parseDateKey(todayKey)
  if (parts === null) return null

  const total = parts.year * 12 + (parts.month - 1) - 1
  const year = Math.floor(total / 12)
  const monthIndex = ((total % 12) + 12) % 12
  return rangeOfMonthKey(`${String(year).padStart(4, '0')}-${pad2(monthIndex + 1)}`)
}

/** 今年 1 月 1 日 ～ 今天。 */
export function currentYearToDateRange(todayKey: string): DateRange | null {
  const parts = parseDateKey(todayKey)
  if (parts === null) return null
  return { from: `${String(parts.year).padStart(4, '0')}-01-01`, to: todayKey }
}

/** 預設範圍：本月 1 號 → 今天；todayKey 壞掉時退回「全部」讓畫面仍有合法值。 */
export function defaultExportRange(todayKey: string = todayDateKey()): DateRange {
  return currentMonthToDateRange(todayKey) ?? ALL_TIME_RANGE
}

/**
 * 快速選項 → 日期範圍。
 *
 * 「本月」刻意只到**今天**：與預設範圍一致，使用者按 chip 不會突然把未來日期拉進來。
 */
export function rangeForPreset(
  preset: ExportRangePreset,
  todayKey: string = todayDateKey(),
): DateRange {
  switch (preset) {
    case 'thisMonth':
      return currentMonthToDateRange(todayKey) ?? ALL_TIME_RANGE
    case 'lastMonth':
      return previousMonthRange(todayKey) ?? ALL_TIME_RANGE
    case 'thisYear':
      return currentYearToDateRange(todayKey) ?? ALL_TIME_RANGE
    case 'all':
      return ALL_TIME_RANGE
  }
}

/** 目前範圍對應哪一個快速選項；自訂範圍（例如手動改過日期）回 null。 */
export function presetOfRange(
  range: DateRange,
  todayKey: string = todayDateKey(),
): ExportRangePreset | null {
  const candidates: readonly ExportRangePreset[] = ['thisMonth', 'lastMonth', 'thisYear', 'all']
  for (const preset of candidates) {
    const candidate = rangeForPreset(preset, todayKey)
    if (candidate.from === range.from && candidate.to === range.to) return preset
  }
  return null
}

/**
 * 範圍驗證；合法回 null，不合法回可直接顯示的中文訊息。
 *
 * 這裡是匯出按鈕 disabled 的唯一依據：畫面不必自己比字串。
 */
export function rangeValidationMessage(from: string, to: string): string | null {
  const fromParts = parseDateKey(from)
  if (fromParts === null) return '「從」日期不合法，請重新選擇（格式 YYYY-MM-DD）。'

  const toParts = parseDateKey(to)
  if (toParts === null) return '「到」日期不合法，請重新選擇（格式 YYYY-MM-DD）。'

  if (from > to) return '「從」日期不能晚於「到」日期，請調整後再匯出。'

  return null
}

/** 範圍是否合法（給 disabled 判斷用）。 */
export function isRangeValid(from: string, to: string): boolean {
  return rangeValidationMessage(from, to) === null
}

/** 顯示用範圍文字：2026-01-01 ～ 2026-01-31（成功訊息與除錯都用同一個格式）。 */
export function formatRangeLabel(range: DateRange): string {
  return `${range.from} ～ ${range.to}`
}
