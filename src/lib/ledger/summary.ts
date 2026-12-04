import type { MonthSummary, Transaction } from '../../data/repos/types'
import type { Minor } from '../money'
import { shareForViewer } from '../report/attribution'

/**
 * 月結聚合（PROJECT.md §4.2.2、§7.3）。
 *
 * 規則全部集中在這裡，UI 不做任何加總：
 * 1. 轉帳（kind = 'transfer'）不計入收支（§7.3-1）。
 * 2. 軟刪除不計入（§7.1）。
 * 3. OCR 只到 recognized（未確認）不計入（§7.3-11）。
 * 4. shared 交易按分攤計入「我的份額」；尾數規則見 lib/report/attribution.ts（§7.3-9）。
 */

/** 這筆交易是否該計入報表（不含分攤）。 */
export function countsInReports(transaction: Transaction): boolean {
  if (transaction.deletedAt !== null) return false
  if (transaction.kind === 'transfer') return false
  if (transaction.ocrStatus === 'recognized') return false
  return true
}

/** 從某位使用者的角度看，這筆交易他承擔多少（已含分攤與尾數規則）。 */
export function viewerShareMinor(transaction: Transaction, viewerUserId: string): Minor {
  return shareForViewer({
    amountMinor: transaction.baseAmountMinor,
    attribution: transaction.attribution,
    splitRatio: transaction.splitRatio,
    viewerIsPayer: transaction.payerUserId === viewerUserId,
  })
}

export interface SummariseInput {
  readonly transactions: readonly Transaction[]
  readonly viewerUserId: string
}

export interface SummariseResult extends MonthSummary {
  /** 共同支出中「我付了多少」（給月度頁的共同支出區塊用） */
  readonly sharedPaidByMeMinor: Minor
  /** 共同支出中「對方付了多少」 */
  readonly sharedPaidByOtherMinor: Minor
}

export function summariseMonth({ transactions, viewerUserId }: SummariseInput): SummariseResult {
  let incomeMinor = 0
  let expenseMinor = 0
  let transferMinor = 0
  let transactionCount = 0
  let sharedPaidByMeMinor = 0
  let sharedPaidByOtherMinor = 0

  const byCategory = new Map<string | null, Minor>()

  for (const transaction of transactions) {
    if (transaction.deletedAt !== null) continue
    if (transaction.ocrStatus === 'recognized') continue

    if (transaction.kind === 'transfer') {
      // 轉帳金額只做顯示（例如「本月轉帳 3 筆」），不進收支。
      transferMinor += Math.abs(transaction.baseAmountMinor)
      continue
    }

    const share = viewerShareMinor(transaction, viewerUserId)
    if (share === 0) continue

    transactionCount += 1

    if (transaction.attribution === 'shared') {
      if (transaction.payerUserId === viewerUserId) sharedPaidByMeMinor += share
      else sharedPaidByOtherMinor += share
    }

    if (transaction.kind === 'expense') {
      expenseMinor += share
      byCategory.set(
        transaction.categoryId,
        (byCategory.get(transaction.categoryId) ?? 0) + share,
      )
    } else {
      incomeMinor += share
    }
  }

  const byCategoryList = [...byCategory.entries()]
    .map(([categoryId, expense]) => ({ categoryId, expenseMinor: expense }))
    .sort((a, b) => b.expenseMinor - a.expenseMinor)

  return {
    incomeMinor,
    expenseMinor,
    netMinor: incomeMinor - expenseMinor,
    transferMinor,
    transactionCount,
    byCategory: byCategoryList,
    sharedPaidByMeMinor,
    sharedPaidByOtherMinor,
  }
}
