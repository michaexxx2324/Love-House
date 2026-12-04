import type { Trip, WalletType } from '../../../data/repos/types'

/**
 * 旅行記帳的日期／文字格式（PROJECT.md §4.2.3、§8 架構紀律 4、N6 文字集中）。
 *
 * 所有旅行相關的中文字串集中在這個檔案，JSX 不自己拼日期；
 * 之後要改格式（換分隔符、改「週四」寫法）只動這裡。
 */

export type TripDateStatus = 'ongoing' | 'finished'

/** 0 = 週日 … 6 = 週六 */
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const

const WALLET_TYPE_LABELS: Record<WalletType, string> = {
  cash: '現金',
  bank: '銀行',
  credit: '信用卡',
  receivable: '應收',
  payable: '應付',
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * 今天的日期（YYYY-MM-DD）。
 *
 * 旅行的狀態與預設記帳日期都以裝置本地日期為準，這與日曆的「今天」一致；
 * 只讀本地年月日，不做時區換算（專案兩人在同一時區，§7.1 日期規範）。
 */
export function todayDateKey(now: Date = new Date()): string {
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

/** 「2026/12/03」 */
export function formatDateShort(dateKey: string): string {
  const parts = dateKey.split('-')
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (year === undefined || month === undefined || day === undefined) return dateKey
  return `${year}/${month}/${day}`
}

/** 起訖日；同一天或沒有結束日時只顯示一天（例：2026/12/03）。 */
export function formatDateRange(startsOn: string, endsOn: string | null): string {
  const start = formatDateShort(startsOn)
  if (endsOn === null || endsOn === startsOn) return start
  return `${start} – ${formatDateShort(endsOn)}`
}

/** 「2026 年 12 月 3 日（週四）」 */
export function formatDateHeading(dateKey: string): string {
  const parts = dateKey.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (year === undefined || month === undefined || day === undefined) return dateKey
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return dateKey
  const weekday = WEEKDAY_LABELS[new Date(year, month - 1, day, 12).getDay()] ?? ''
  return `${year} 年 ${month} 月 ${day} 日（週${weekday}）`
}

/**
 * 旅行狀態用日期判斷，不信任資料庫的 status 欄位。
 *
 * 結束日已過 → 已結束；其餘（含尚未出發）→ 進行中。
 * §4.2.3 只要求「進行中／已結束」兩種，因此未出發的旅行先歸在進行中區塊，
 * 卡片上仍會顯示實際起訖日。
 */
export function dateStatusOf(trip: Trip, today: string = todayDateKey()): TripDateStatus {
  if (trip.endsOn !== null && today > trip.endsOn) return 'finished'
  return 'ongoing'
}

export function statusLabel(status: TripDateStatus): string {
  return status === 'finished' ? '已結束' : '進行中'
}

/** 匯率顯示：去掉多餘的 0，但保留最多 8 位小數（對應 DB numeric(18,8)）。 */
export function formatRate(rate: number): string {
  if (!Number.isFinite(rate)) return ''
  const fixed = rate.toFixed(8).replace(/\.?0+$/, '')
  return fixed === '' ? '0' : fixed
}

/** 「50%」；比例超出 0–1 時夾住，避免畫面出現負百分比。 */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0%'
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
  return `${percent}%`
}

export function walletTypeLabel(type: WalletType): string {
  return WALLET_TYPE_LABELS[type]
}

/** 分攤比例的顯示：付款人比例 0.6 → 「60 : 40」。 */
export function formatSplitRatio(splitRatio: number): string {
  const payer = Math.round(Math.min(1, Math.max(0, splitRatio)) * 100)
  return `${payer} : ${100 - payer}`
}
