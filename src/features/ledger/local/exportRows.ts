import type { Category, Ledger, Transaction, Wallet } from '../../../data/repos/types'
import type { ExportRow } from '../../../lib/export/csv'
import type { Minor } from '../../../lib/money'
import { viewerShareMinor } from '../../../lib/ledger/summary'

/**
 * 把「各帳本的交易」轉成 CSV 用的欄位（M3.3 匯出，2026-12-03）。
 *
 * 為什麼要這一層純函式：
 * - 匯出是一次性的快照，錯了很難補救；名稱對不到、重複計算、轉帳被算進收支
 *   都只能靠事先測試擋住。
 * - 畫面上的 listByRange 語意是「我的帳本 ∪ 我可見的 couple 交易」，旅行帳本
 *   的交易也是 couple 可見，所以查多本帳本時**同一個 id 會出現很多次**。
 *   這裡用 id 去重，並且一律以交易自己的 ledgerId 決定它屬於哪一本帳本。
 *
 * 明確規則（對齊 PROJECT.md §7.3 與 lib/ledger/summary.ts）：
 * 1. 軟刪除（deletedAt !== null）不匯出。
 * 2. 轉帳（kind = 'transfer'）**兩腿照樣匯出**（使用者要看得到轉帳），
 *    但合計只算 expense／income。
 * 3. OCR 未確認（ocrStatus = 'recognized'）照樣匯出（CSV 有「狀態」欄可辨識），
 *    但不計入合計 —— 與月結一致（§7.3-11）。
 * 4. 合計一律用 viewerShareMinor（我的份額，結算幣別），不看原幣金額。
 * 5. 查不到名稱時的顯示：帳本「未知帳本」、錢包「未知錢包」、分類「其他分類」；
 *    交易本來就沒有分類（categoryId = null）時留 null，由 buildCsv 顯示「未分類」。
 *
 * 這裡不讀任何 repository，資料由呼叫方（useExportPreview）查好傳進來。
 */

export const UNKNOWN_LEDGER_NAME = '未知帳本'
export const UNKNOWN_WALLET_NAME = '未知錢包'
export const OTHER_CATEGORY_NAME = '其他分類'

/** 一本帳本 + 它自己的錢包／分類／交易（都已經用同一段日期查好）。 */
export interface ExportLedgerSource {
  readonly ledger: Ledger
  readonly transactions: readonly Transaction[]
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
}

/** 一次匯出要處理的全部資料：個人帳本在前，旅行帳本在後。 */
export interface ExportDataset {
  readonly viewerUserId: string
  readonly sources: readonly ExportLedgerSource[]
}

export interface ExportTotals {
  /** 匯出的筆數（含轉帳兩腿）；與 CSV 的資料列數一致。 */
  readonly transactionCount: number
  /** 我的份額合計（結算幣別），只算 expense 且 OCR 已確認 */
  readonly expenseMinor: Minor
  /** 我的份額合計（結算幣別），只算 income 且 OCR 已確認 */
  readonly incomeMinor: Minor
}

export interface ExportResult {
  readonly rows: readonly ExportRow[]
  readonly totals: ExportTotals
}

/** 交易是否要出現在匯出檔（軟刪除不匯出，其餘照匯）。 */
export function isExportable(transaction: Transaction): boolean {
  return transaction.deletedAt === null
}

/** 匯出順序：日期新到舊；同日依建立時間新到舊；最後用 id 保證穩定。 */
function compareTransactions(a: Transaction, b: Transaction): number {
  if (a.occurredOn !== b.occurredOn) return a.occurredOn < b.occurredOn ? 1 : -1
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

interface ExportContext {
  readonly transactions: readonly Transaction[]
  readonly ledgerNameById: ReadonlyMap<string, string>
  readonly walletNameById: ReadonlyMap<string, string>
  readonly categoryNameById: ReadonlyMap<string, string>
}

/**
 * 收集要匯出的交易（去重＋排序）與名稱對照表。
 *
 * 去重順序：先出現的為準（呼叫方把個人帳本放第一個），所以同一個 id
 * 不會因為旅行帳本的查詢結果（含全部 couple 交易）而被記兩次。
 */
function collectContext(dataset: ExportDataset): ExportContext {
  const ledgerNameById = new Map<string, string>()
  const walletNameById = new Map<string, string>()
  const categoryNameById = new Map<string, string>()
  const seenIds = new Set<string>()
  const transactions: Transaction[] = []

  for (const source of dataset.sources) {
    ledgerNameById.set(source.ledger.id, source.ledger.name)
    for (const wallet of source.wallets) walletNameById.set(wallet.id, wallet.name)
    for (const category of source.categories) categoryNameById.set(category.id, category.name)

    for (const transaction of source.transactions) {
      if (!isExportable(transaction)) continue
      if (seenIds.has(transaction.id)) continue
      seenIds.add(transaction.id)
      transactions.push(transaction)
    }
  }

  transactions.sort(compareTransactions)

  return { transactions, ledgerNameById, walletNameById, categoryNameById }
}

function ledgerNameOf(context: ExportContext, ledgerId: string): string {
  return context.ledgerNameById.get(ledgerId) ?? UNKNOWN_LEDGER_NAME
}

function walletNameOf(context: ExportContext, walletId: string): string {
  return context.walletNameById.get(walletId) ?? UNKNOWN_WALLET_NAME
}

/**
 * 分類名稱：真的沒有分類 → null（CSV 顯示「未分類」）；
 * 有 categoryId 但名稱查不到（對方帳本的分類／已刪除的分類）→「其他分類」。
 */
function categoryNameOf(context: ExportContext, transaction: Transaction): string | null {
  if (transaction.categoryId === null) return null
  return context.categoryNameById.get(transaction.categoryId) ?? OTHER_CATEGORY_NAME
}

/** 單筆交易 → CSV 欄位。轉帳腿沿用帶正負號的 amountMinor（§7.3-1）。 */
function toExportRow(
  context: ExportContext,
  transaction: Transaction,
  viewerUserId: string,
): ExportRow {
  return {
    occurredOn: transaction.occurredOn,
    kind: transaction.kind,
    ledgerName: ledgerNameOf(context, transaction.ledgerId),
    walletName: walletNameOf(context, transaction.walletId),
    categoryName: categoryNameOf(context, transaction),
    note: transaction.note,
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    fxRate: transaction.fxRate,
    shareMinor: viewerShareMinor(transaction, viewerUserId),
    attribution: transaction.attribution,
    ocrStatus: transaction.ocrStatus,
  }
}

/**
 * 合計：只算 expense／income，且排除軟刪除與 OCR 未確認，與 summariseMonth 一致。
 *
 * 為什麼從交易（而不是從 ExportRow）算：ExportRow.shareMinor 已經轉成「我的份額」，
 * 但 CSV 的金額字串用該列的 currency 決定小數位；合計走 Minor 整數才不會有精度問題。
 */
function summariseTransactions(
  transactions: readonly Transaction[],
  viewerUserId: string,
): ExportTotals {
  let expenseMinor = 0
  let incomeMinor = 0

  for (const transaction of transactions) {
    if (transaction.deletedAt !== null) continue
    if (transaction.ocrStatus === 'recognized') continue
    if (transaction.kind === 'transfer') continue

    const share = viewerShareMinor(transaction, viewerUserId)
    if (transaction.kind === 'expense') {
      expenseMinor += share
    } else {
      incomeMinor += share
    }
  }

  return { transactionCount: transactions.length, expenseMinor, incomeMinor }
}

/** 只要 CSV 資料列時用這個（測試與呼叫方都走同一條路徑）。 */
export function toExportRows(dataset: ExportDataset): readonly ExportRow[] {
  const context = collectContext(dataset)
  return context.transactions.map((transaction) =>
    toExportRow(context, transaction, dataset.viewerUserId),
  )
}

/** 只要預覽合計時用這個。 */
export function summariseExport(dataset: ExportDataset): ExportTotals {
  const context = collectContext(dataset)
  return summariseTransactions(context.transactions, dataset.viewerUserId)
}

/**
 * 一次算出 CSV 資料列與預覽合計。
 *
 * 刻意合成一個函式：畫面要同時顯示「共 N 筆」與匯出同一個 N 筆，
 * 兩次呼叫各自去重雖然結果相同，但多一份重複的計算與走鐘的機會。
 */
export function buildExport(dataset: ExportDataset): ExportResult {
  const context = collectContext(dataset)
  return {
    rows: context.transactions.map((transaction) =>
      toExportRow(context, transaction, dataset.viewerUserId),
    ),
    totals: summariseTransactions(context.transactions, dataset.viewerUserId),
  }
}
