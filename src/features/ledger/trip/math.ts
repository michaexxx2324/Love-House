import type { Category, Transaction } from '../../../data/repos/types'
import { countsInReports } from '../../../lib/ledger/summary'
import type { Minor } from '../../../lib/money'
import { decimalToMinor, formatMinor, minorToDecimal } from '../../../lib/money'

/**
 * 旅行報表的純計算（PROJECT.md §4.2.3、§4.2.6）。
 *
 * 規則與月結一致（沿用 lib/ledger/summary.ts 的 countsInReports）：
 * - 轉帳不計入收支（§7.3-1）
 * - 軟刪除不計入（§7.1）
 * - OCR 只到 recognized（未確認）不計入（§7.3-11）
 *
 * 這裡算的是「整趟旅行的全額」；「我的份額」由 summariseMonth 依分攤計算。
 * 旅行消費本來就不併入月度總額（§4.2.6 預設關），UI 只負責呈現。
 */

/** 計入旅行報表的支出（不含轉帳、未確認 OCR、軟刪除）。 */
export function reportableExpenses(transactions: readonly Transaction[]): readonly Transaction[] {
  return transactions.filter(
    (transaction) => transaction.kind === 'expense' && countsInReports(transaction),
  )
}

/**
 * 只保留「這本旅行帳本」的交易。
 *
 * 為什麼需要：transactionRepo.listByRange 的語意是
 * 「該帳本的交易 ∪ 我可見的 shared 交易」（2026-12-03 放寬，讓個人月度頁
 * 也算得到對方記的共同支出）。旅行頁拿的是旅行帳本的 ledgerId，
 * 若不篩選，伴侶個人帳本裡「算兩人」的日常支出會被誤算進旅費與結算。
 *
 * 同時依 id 去重，避免日後 repo 改用 UNION 時同一列出現兩次。
 */
export function tripLedgerTransactions(
  transactions: readonly Transaction[],
  ledgerId: string,
): readonly Transaction[] {
  const byId = new Map<string, Transaction>()
  for (const transaction of transactions) {
    if (transaction.ledgerId !== ledgerId) continue
    byId.set(transaction.id, transaction)
  }
  return [...byId.values()]
}

/** 整趟旅行的支出總額（兩人合計，結算幣別）。 */
export function totalExpenseMinor(transactions: readonly Transaction[]): Minor {
  let total = 0
  for (const transaction of reportableExpenses(transactions)) {
    total += transaction.baseAmountMinor
  }
  return total
}

export interface CategoryShareRow {
  readonly categoryId: string | null
  readonly name: string
  /** 這個分類的支出總額（全額，不是我的份額） */
  readonly amountMinor: Minor
  /** 佔旅行總支出的比例 0–1 */
  readonly ratio: number
}

/** 分類佔比：依金額由大到小；分類被刪或找不到時顯示「未分類」。 */
export function categoryShareRows(
  transactions: readonly Transaction[],
  categories: readonly Category[],
): readonly CategoryShareRow[] {
  const nameById = new Map<string, string>()
  for (const category of categories) nameById.set(category.id, category.name)

  const amountByCategory = new Map<string | null, Minor>()
  let total = 0
  for (const transaction of reportableExpenses(transactions)) {
    amountByCategory.set(
      transaction.categoryId,
      (amountByCategory.get(transaction.categoryId) ?? 0) + transaction.baseAmountMinor,
    )
    total += transaction.baseAmountMinor
  }

  return [...amountByCategory.entries()]
    .map(([categoryId, amountMinor]) => ({
      categoryId,
      name: categoryId === null ? '未分類' : (nameById.get(categoryId) ?? '未分類'),
      amountMinor,
      ratio: total > 0 ? amountMinor / total : 0,
    }))
    .sort((a, b) => b.amountMinor - a.amountMinor)
}

export interface DailySpendRow {
  /** YYYY-MM-DD */
  readonly date: string
  readonly amountMinor: Minor
  /** 佔單日最高支出的比例 0–1（給長條圖用） */
  readonly ratio: number
}

/** 每日趨勢：依日期由舊到新，ratio 以當趟最高單日支出為 1。 */
export function dailySpendRows(transactions: readonly Transaction[]): readonly DailySpendRow[] {
  const amountByDate = new Map<string, Minor>()
  for (const transaction of reportableExpenses(transactions)) {
    amountByDate.set(
      transaction.occurredOn,
      (amountByDate.get(transaction.occurredOn) ?? 0) + transaction.baseAmountMinor,
    )
  }

  const entries = [...amountByDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
  let max = 0
  for (const [, amount] of entries) {
    if (amount > max) max = amount
  }

  return entries.map(([date, amountMinor]) => ({
    date,
    amountMinor,
    ratio: max > 0 ? amountMinor / max : 0,
  }))
}

/**
 * 原幣金額 → 結算幣別金額（最小單位）。
 *
 * 匯率的定義是「1 原幣（大單位）＝ X 結算幣別（大單位）」，
 * 兩邊的小數位可能不同（HKD 2 位、JPY 0 位），所以不能直接把兩個 minor 相乘：
 *   100 日圓（100 minor）× 0.0523 HKD/JPY = 5.23 HKD = 523 minor。
 * 這裡先轉成顯示用小數再乘，最後回到結算幣別的 minor。
 *
 * @returns 無法換算或超出安全整數範圍時回 null（呼叫方顯示錯誤，不默默截斷）
 */
export function convertToBaseMinor(
  amountMinor: Minor,
  currency: string,
  fxRate: number,
  settlementCurrency: string,
): Minor | null {
  if (!Number.isFinite(fxRate) || fxRate <= 0) return null
  const converted = decimalToMinor(minorToDecimal(amountMinor, currency) * fxRate, settlementCurrency)
  return Number.isSafeInteger(converted) ? converted : null
}

/** 交易金額的文字（原幣別）。供列表與表單預覽共用，避免各處自行拼接。 */
export function formatTransactionAmount(transaction: Transaction): string {
  return formatMinor(transaction.amountMinor, transaction.currency)
}

/** 結算幣別金額的文字。 */
export function formatSettlementAmount(minor: Minor, settlementCurrency: string): string {
  return formatMinor(minor, settlementCurrency)
}
