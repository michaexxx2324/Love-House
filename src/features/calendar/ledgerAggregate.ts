import type { Category, Transaction, Wallet } from '../../data/repos/types'
import { countsInReports, viewerShareMinor } from '../../lib/ledger/summary'
import type { Minor } from '../../lib/money'
import { dateKeyOf } from './monthGrid'

/**
 * 日曆 × 記帳的每日彙總（M3.1、PROJECT.md §4.2.5、§4.2.6、§7.3-13）。
 *
 * 這裡是純函式：不碰 React、不呼叫 repo、不讀 Date 的時區，單元測試可直接餵交易。
 *
 * 四條規則（全部集中在這個檔案，UI 不加總）：
 * 1. 只計入 `countsInReports` 為真的交易：轉帳、軟刪除、未確認的 OCR 一律不列入
 *    （與 lib/ledger/summary.ts 的月結規則一致）。
 * 2. 旅行帳本的交易一律排除（§4.2.6：月報預設不併入旅行）。原因是
 *    `transactionRepo.listByRange` 回傳「我的帳本 ∪ 我可見的 shared」，
 *    旅行帳本的交易也是 couple 可見，所以一定會混進來，必須自己濾掉。
 * 3. 金額一律用 `viewerShareMinor` 算「我的份額」；份額為 0 的交易直接略過
 *    （例如 splitRatio = 0 的共同支出，我完全不用負擔），避免出現 0 元帳目列。
 * 4. 跨幣別的交易是**名目相加**（本地帳本本來就沒有統一結算幣別），
 *    與 lib/ledger/summary.ts 的月結一致；換算屬旅行記帳（M3）。
 */

export interface DayLedgerSummary {
  /** 我的份額合計（支出） */
  readonly expenseMinor: Minor
  /** 我的份額合計（收入） */
  readonly incomeMinor: Minor
  /** 當日帳目筆數（與 transactions.length 相同） */
  readonly count: number
  /** 當日交易（新到舊）；已排除旅行、轉帳、軟刪除、未確認 OCR 與份額 0 */
  readonly transactions: readonly Transaction[]
  /**
   * transaction.id → 我的份額。
   *
   * 交易物件本身只有原始金額；清單每一列要顯示「我的份額」，
   * 所以在這裡一次算好，避免 UI 再呼叫 viewerShareMinor 或自行乘比例。
   */
  readonly shareMinorByTransactionId: ReadonlyMap<string, Minor>
}

export interface BuildLedgerByDateInput {
  /** `transactionRepo.listByRange` 的回傳值（含我的帳本與我可見的 shared） */
  readonly transactions: readonly Transaction[]
  /** `ledgerRepo.listTripLedgers()` 的 id 集合，用來排除旅行帳本 */
  readonly tripLedgerIds: ReadonlySet<string>
  /** 目前登入者；用來算「我的份額」 */
  readonly viewerUserId: string
}

interface MutableDaySummary {
  expenseMinor: Minor
  incomeMinor: Minor
  transactions: Transaction[]
  shareMinorByTransactionId: Map<string, Minor>
}

/** 同一天內新到舊；與 repo 的 `created_at desc` 一致，並用 id 保證順序穩定。 */
function compareTransactionsNewestFirst(a: Transaction, b: Transaction): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

/**
 * 把一批交易彙總成「日期 → 當日帳目」。
 *
 * 回傳的 Map 只包含真的有帳目的日期；呼叫端用 `byDate.get(dateKey)` 查，
 * 查不到就是那天沒有帳目。
 */
export function buildLedgerByDate(input: BuildLedgerByDateInput): Map<string, DayLedgerSummary> {
  const buckets = new Map<string, MutableDaySummary>()

  for (const transaction of input.transactions) {
    if (input.tripLedgerIds.has(transaction.ledgerId)) continue
    if (!countsInReports(transaction)) continue

    const share = viewerShareMinor(transaction, input.viewerUserId)
    if (share === 0) continue

    const bucket = buckets.get(transaction.occurredOn) ?? {
      expenseMinor: 0,
      incomeMinor: 0,
      transactions: [],
      shareMinorByTransactionId: new Map<string, Minor>(),
    }

    // countsInReports 已排除 transfer，所以這裡只會是 expense / income。
    if (transaction.kind === 'expense') {
      bucket.expenseMinor += share
    } else {
      bucket.incomeMinor += share
    }
    bucket.transactions.push(transaction)
    bucket.shareMinorByTransactionId.set(transaction.id, share)
    buckets.set(transaction.occurredOn, bucket)
  }

  const byDate = new Map<string, DayLedgerSummary>()
  for (const [dateKey, bucket] of buckets) {
    byDate.set(dateKey, {
      expenseMinor: bucket.expenseMinor,
      incomeMinor: bucket.incomeMinor,
      count: bucket.transactions.length,
      transactions: [...bucket.transactions].sort(compareTransactionsNewestFirst),
      shareMinorByTransactionId: bucket.shareMinorByTransactionId,
    })
  }
  return byDate
}

export interface MonthRange {
  /** 當月第一天 YYYY-MM-DD */
  readonly start: string
  /** 當月最後一天 YYYY-MM-DD */
  readonly end: string
}

/**
 * 某個月查交易用的日期範圍（含頭含尾）。
 *
 * 用 `Date.UTC` 只取「這個月有幾天」（日曆事實），不做任何本地時區換算；
 * 日期字串本身由 monthGrid.dateKeyOf 組成（與月曆格線同一套驗證）。
 */
export function monthDateRange(year: number, monthIndex: number): MonthRange {
  const start = dateKeyOf(year, monthIndex, 1)
  // Date.UTC(year, monthIndex + 1, 0) = 下個月第 0 天 = 本月最後一天。
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const end = dateKeyOf(year, monthIndex, lastDay)
  return { start, end }
}

/** 未歸檔的錢包（快速記帳只接受這些；§7.3-6）。 */
export function activeWallets(wallets: readonly Wallet[]): readonly Wallet[] {
  return wallets.filter((wallet) => !wallet.archived)
}

/** 沒有錢包時的顯示幣別；本地帳本沒有統一結算幣別，先沿用專案既有預設。 */
const DEFAULT_DISPLAY_CURRENCY = 'HKD'

/**
 * 日曆金額要用哪個幣別顯示。
 *
 * 本地帳本沒有「帳本結算幣別」欄位（只有錢包各自帶 currency），
 * 所以取第一個未歸檔錢包的幣別；全部歸檔時退回第一個錢包；完全沒有錢包才用 HKD。
 */
export function displayCurrencyOf(wallets: readonly Wallet[]): string {
  const first = activeWallets(wallets)[0] ?? wallets[0]
  return first === undefined ? DEFAULT_DISPLAY_CURRENCY : first.currency
}

/**
 * 交易列的分類名稱。
 *
 * - 沒有分類 → 「未分類」（需求指定）
 * - 分類 id 存在但查不到：可能是對方個人帳本的分類（我看不到），
 *   或之後被軟刪除。這裡不假裝是「未分類」，用「其他分類」誠實標示。
 */
export function categoryNameOf(
  categoryId: string | null,
  categories: ReadonlyMap<string, Category>,
): string {
  if (categoryId === null) return '未分類'
  return categories.get(categoryId)?.name ?? '其他分類'
}
