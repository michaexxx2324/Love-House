import type { Transaction, TransactionKind, WalletType } from '../../../data/repos/types'
import type { Minor } from '../../../lib/money'
import { formatMinor } from '../../../lib/money'
import type { Attribution } from '../../../lib/report/attribution'

/**
 * 記帳的顯示格式（PROJECT.md §4.2.2、§8 架構紀律 4、N6 介面文字集中）。
 *
 * 所有中文日期、金額與列舉名稱都集中在這裡，JSX 不自己拼字串。
 * 金額一律經 lib/money 的 formatMinor，**不得自己除 100**（§7.3-4：JPY／KRW 是 0 位）。
 */

/** 0=週日 … 6=週六 */
const WEEKDAY_LONG = ['週日', '週一', '週二', '週三', '週四', '週五', '週六']

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * 今天的日期（YYYY-MM-DD）。
 *
 * 「今天」本來就是裝置本地日期，所以用 Date 的本地欄位讀取；
 * 其餘月分加減一律走 shiftMonthKey（只做顯示用的年月正規化）。
 */
export function todayDateKey(now: Date = new Date()): string {
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

/** 現在的月份鍵（YYYY-MM）。 */
export function currentMonthKey(now: Date = new Date()): string {
  return todayDateKey(now).slice(0, 7)
}

export interface MonthKeyParts {
  readonly year: number
  readonly monthIndex: number
}

/** 解析 YYYY-MM；格式不對回 null（不猜、不默默補值）。 */
export function parseMonthKey(monthKey: string): MonthKeyParts | null {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null
  return { year, monthIndex: month - 1 }
}

/** 「2026 年 12 月」 */
export function formatMonthKeyTitle(monthKey: string): string {
  const parts = parseMonthKey(monthKey)
  if (parts === null) return monthKey
  return `${parts.year} 年 ${parts.monthIndex + 1} 月`
}

/** 月份前後移動；跨年由年月總數換算，不碰 Date 的時區。 */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const parts = parseMonthKey(monthKey)
  if (parts === null) return monthKey
  const total = parts.year * 12 + parts.monthIndex + delta
  const year = Math.floor(total / 12)
  const monthIndex = ((total % 12) + 12) % 12
  return `${year}-${pad2(monthIndex + 1)}`
}

/** 「12 月 3 日（週四）」 */
export function formatDayHeading(dateKey: string): string {
  const parts = dateKey.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateKey
  }
  const weekday = WEEKDAY_LONG[new Date(year, month - 1, day, 12).getDay()] ?? ''
  return `${month} 月 ${day} 日（${weekday}）`
}

/** 「HKD 1,234.56」；負數維持在幣別前（-HKD 12.00），避免與千分位混淆。 */
export function formatMoney(minor: Minor, currency: string): string {
  const text = formatMinor(minor, currency)
  return text.startsWith('-') ? `-${currency} ${text.slice(1)}` : `${currency} ${text}`
}

/**
 * 交易列表要顯示的金額（含方向）。
 *
 * - 支出：負（錢包減少）
 * - 收入：正
 * - 轉帳：amountMinor 建立時已帶正負號（§7.3-1），直接沿用
 */
export function transactionDisplayMinor(transaction: Transaction): Minor {
  switch (transaction.kind) {
    case 'expense':
      return -Math.abs(transaction.amountMinor)
    case 'income':
      return Math.abs(transaction.amountMinor)
    case 'transfer':
      return transaction.amountMinor
    default:
      return transaction.amountMinor
  }
}

export function formatTransactionAmount(transaction: Transaction): string {
  return formatMoney(transactionDisplayMinor(transaction), transaction.currency)
}

const WALLET_TYPE_LABELS: Readonly<Record<WalletType, string>> = {
  cash: '現金',
  bank: '銀行',
  credit: '信用卡',
  receivable: '應收',
  payable: '應付',
}

export function walletTypeLabel(type: WalletType): string {
  return WALLET_TYPE_LABELS[type]
}

export function walletTypeOptions(): readonly { readonly label: string; readonly value: WalletType }[] {
  return [
    { label: WALLET_TYPE_LABELS.cash, value: 'cash' },
    { label: WALLET_TYPE_LABELS.bank, value: 'bank' },
    { label: WALLET_TYPE_LABELS.credit, value: 'credit' },
    { label: WALLET_TYPE_LABELS.receivable, value: 'receivable' },
    { label: WALLET_TYPE_LABELS.payable, value: 'payable' },
  ]
}

const TRANSACTION_KIND_LABELS: Readonly<Record<TransactionKind, string>> = {
  expense: '支出',
  income: '收入',
  transfer: '轉帳',
}

export function transactionKindLabel(kind: TransactionKind): string {
  return TRANSACTION_KIND_LABELS[kind]
}

export function transactionKindOptions(): readonly {
  readonly label: string
  readonly value: TransactionKind
}[] {
  return [
    { label: TRANSACTION_KIND_LABELS.expense, value: 'expense' },
    { label: TRANSACTION_KIND_LABELS.income, value: 'income' },
    { label: TRANSACTION_KIND_LABELS.transfer, value: 'transfer' },
  ]
}

const ATTRIBUTION_LABELS: Readonly<Record<Attribution, string>> = {
  self: '私人',
  shared: '共同',
}

/** 「共同」（算兩人）／「私人」（只算我）— §4.2.5。 */
export function attributionLabel(attribution: Attribution): string {
  return ATTRIBUTION_LABELS[attribution]
}

/** 目標進度 0–1；目標金額 <= 0 時回 0（不顯示 NaN 或負進度）。 */
export function goalProgressRatio(savedMinor: Minor, targetMinor: Minor): number {
  if (targetMinor <= 0) return 0
  const ratio = savedMinor / targetMinor
  if (!Number.isFinite(ratio)) return 0
  return Math.min(1, Math.max(0, ratio))
}

/** 「62%」 */
export function formatProgressPercent(ratio: number): string {
  return `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`
}
