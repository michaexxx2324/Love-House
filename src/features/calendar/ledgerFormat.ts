import type { TransactionKind } from '../../data/repos/types'
import { exponentOf } from '../../lib/currency'
import type { Minor } from '../../lib/money'
import { formatMinor } from '../../lib/money'
import type { Attribution } from '../../lib/report/attribution'

/**
 * 日曆上記帳金額的顯示格式（M3.1、PROJECT.md §8 架構紀律 4、N6 文字集中）。
 *
 * 金額一律經 lib/money 的 formatMinor，**不得自己除 100**
 * （§7.3-4：JPY／KRW 是 0 位，硬除 100 會直接錯）。
 * 這個檔案只做「排版」，不做任何加總；加總在 ledgerAggregate.ts。
 */

/** 淨額方向：支出（負）用 danger、收入（正）用 success。 */
export type DayNetTone = 'income' | 'expense'

export interface DayNetLabel {
  /** 例如「−320.00」「+1.2k」 */
  readonly text: string
  readonly tone: DayNetTone
}

/**
 * 大於等於 1000（主幣別單位）就簡寫成 k。
 *
 * 為什麼需要：日曆一格大約 40–50pt 寬，`formatMinor` 的完整字串
 * （例如「−12,345.67」）一定被截斷；簡寫後「−12k」才放得下。
 * 這只是顯示，**不用於任何計算**，所以允許 1 位小數的四捨五入。
 */
const COMPACT_THRESHOLD_MAJOR = 1000

/**
 * 某一天的淨額標籤（收入 − 支出）。
 *
 * - 淨額 0（或沒有交易）回 null：需求指定不顯示。
 * - 小於 1000 主單位：完整 `formatMinor`（保留該幣別的小數位）。
 * - 大於等於 1000 主單位：1.5k／12k（不顯示小數的千以上）。
 * - 負號用 U+2212「−」而不是 ASCII「-」，在窄格子裡較易辨識。
 */
export function dayNetLabel(netMinor: Minor, currency: string): DayNetLabel | null {
  if (netMinor === 0) return null

  const tone: DayNetTone = netMinor < 0 ? 'expense' : 'income'
  const sign = netMinor < 0 ? '−' : '+'
  const abs = Math.abs(netMinor)
  const exponent = exponentOf(currency)
  const major = abs / 10 ** exponent

  if (major >= COMPACT_THRESHOLD_MAJOR) {
    const thousands = major / 1000
    const compact =
      thousands >= 10 ? String(Math.round(thousands)) : thousands.toFixed(1).replace(/\.0$/, '')
    return { text: `${sign}${compact}k`, tone }
  }

  return { text: `${sign}${formatMinor(abs, currency)}`, tone }
}

/** 「USD 12.00」；負數放在幣別前（-USD 12.00），避免和千分位混淆。 */
export function formatMoney(minor: Minor, currency: string): string {
  const body = formatMinor(minor, currency)
  return body.startsWith('-') ? `-${currency} ${body.slice(1)}` : `${currency} ${body}`
}

/**
 * 交易列要顯示的「我的份額」金額（含方向）：
 * 支出顯示負（錢包減少）、收入顯示正。
 */
export function formatShareMoney(
  shareMinor: Minor,
  kind: TransactionKind,
  currency: string,
): string {
  return kind === 'expense'
    ? formatMoney(-Math.abs(shareMinor), currency)
    : formatMoney(Math.abs(shareMinor), currency)
}

/** 「沒有帳目」／「3 筆」。 */
export function formatLedgerCount(count: number): string {
  return count === 0 ? '沒有帳目' : `${count} 筆`
}

/** 「共同」（算兩人）／「私人」（只算我）— §4.2.5。 */
export function attributionLabel(attribution: Attribution): string {
  return attribution === 'shared' ? '共同' : '私人'
}
