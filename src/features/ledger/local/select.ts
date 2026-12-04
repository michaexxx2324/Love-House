import type { Category, Transaction, Wallet } from '../../../data/repos/types'

/**
 * 從已載入的資料挑出畫面要用的子集（PROJECT.md §4.2.2）。
 *
 * 這裡只做「挑選、排序、分組」，**不做任何金額加總**：
 * 月結一律交給 lib/ledger/summary.ts 的 summariseMonth，
 * 錢包餘額一律交給 lib/ledger/balance.ts 的 walletBalanceMinor。
 */

/** YYYY-MM-DD → YYYY-MM */
export function monthKeyOfDate(dateKey: string): string {
  return dateKey.slice(0, 7)
}

/** 交易排序：日期新的在前；同日則依建立時間新的在前。 */
function compareTransactions(a: Transaction, b: Transaction): number {
  if (a.occurredOn !== b.occurredOn) return a.occurredOn < b.occurredOn ? 1 : -1
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

/**
 * 本月交易（依日期新到舊）。
 *
 * 跨月歸屬規則（§4.2.2「跨月交易歸屬要明確」）：一律以交易自己的
 * `occurredOn` 所屬月份為準，不看建立時間，所以補記上個月的帳不會跑到本月。
 * 軟刪除的資料一律不顯示（listByRange 也會濾，這裡再擋一次以免空資料列穿過）。
 */
export function transactionsInMonth(
  transactions: readonly Transaction[],
  monthKey: string,
): readonly Transaction[] {
  return transactions
    .filter(
      (transaction) =>
        transaction.deletedAt === null && monthKeyOfDate(transaction.occurredOn) === monthKey,
    )
    .sort(compareTransactions)
}

export interface TransactionGroup {
  /** YYYY-MM-DD */
  readonly dateKey: string
  readonly transactions: readonly Transaction[]
}

/**
 * 排除旅行帳本的交易（PROJECT.md §4.2.6：月度報表預設**不含**旅行支出）。
 *
 * 需要這個函式的原因：`transactionRepo.listByRange` 回傳「我的帳本 ∪ 我可見的
 * couple 交易」，旅行帳本的交易也是 couple 可見，所以一定會混在裡面。
 */
export function withoutTripLedger(
  transactions: readonly Transaction[],
  tripLedgerIds: ReadonlySet<string>,
): readonly Transaction[] {
  if (tripLedgerIds.size === 0) return transactions
  return transactions.filter((transaction) => !tripLedgerIds.has(transaction.ledgerId))
}

/** 依日期分組（日期新到舊），給交易列表的日期標題用。 */
export function groupTransactionsByDate(
  transactions: readonly Transaction[],
): readonly TransactionGroup[] {
  const buckets = new Map<string, Transaction[]>()

  for (const transaction of [...transactions].sort(compareTransactions)) {
    const existing = buckets.get(transaction.occurredOn)
    if (existing === undefined) {
      buckets.set(transaction.occurredOn, [transaction])
    } else {
      existing.push(transaction)
    }
  }

  return [...buckets.entries()].map(([dateKey, items]) => ({ dateKey, transactions: items }))
}

/** id → 分類，供交易列表顯示名稱（避免每一列各查一次）。 */
export function categoryMap(categories: readonly Category[]): ReadonlyMap<string, Category> {
  return new Map(categories.map((category) => [category.id, category]))
}

/** id → 錢包，供交易列表顯示「哪個錢包」。 */
export function walletMap(wallets: readonly Wallet[]): ReadonlyMap<string, Wallet> {
  return new Map(wallets.map((wallet) => [wallet.id, wallet]))
}

/** 未歸檔的錢包（歸檔的只保留歷史，不再接受新交易；§7.3-6）。 */
export function activeWallets(wallets: readonly Wallet[]): readonly Wallet[] {
  return wallets.filter((wallet) => !wallet.archived)
}

/** 錢包排序：未歸檔在前，其後依類型與名稱，讓清單位置穩定。 */
export function sortedWallets(wallets: readonly Wallet[]): readonly Wallet[] {
  return [...wallets].sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1
    if (a.type !== b.type) return a.type < b.type ? -1 : 1
    if (a.name !== b.name) return a.name < b.name ? -1 : 1
    return 0
  })
}

/**
 * 畫面上「總額」要用哪個幣別顯示。
 *
 * 本地帳本沒有「帳本結算幣別」欄位（只有錢包各自帶 currency），
 * 所以取第一個未歸檔錢包的幣別；沒有錢包時退回 HKD。
 */
export function displayCurrencyOf(wallets: readonly Wallet[]): string {
  const first = sortedWallets(wallets)[0]
  return first === undefined ? 'HKD' : first.currency
}

/** 錢包是否混用多種幣別（混用時總額是名目相加，要在畫面說清楚）。 */
export function hasMixedWalletCurrency(wallets: readonly Wallet[]): boolean {
  const codes = new Set(activeWallets(wallets).map((wallet) => wallet.currency))
  return codes.size > 1
}

/** 某個分類名稱；找不到（或未分類）時給中文說法。 */
export function categoryLabel(
  categoryId: string | null,
  categories: ReadonlyMap<string, Category>,
): string {
  if (categoryId === null) return '未分類'
  return categories.get(categoryId)?.name ?? '已刪除的分類'
}

/** 某個錢包名稱；找不到時不假裝正常，明確標示。 */
export function walletLabel(walletId: string, wallets: ReadonlyMap<string, Wallet>): string {
  return wallets.get(walletId)?.name ?? '找不到的錢包'
}

/**
 * 把「本次使用期間曾看過、但之後被軟刪除」的分類併回顯示用清單。
 *
 * 為什麼需要：`categoryRepo.listByLedger` 只回傳 `deleted_at is null` 的分類，
 * 但既有交易的 `categoryId` 仍指向被刪除的那一列（§7.3-6 不可孤兒化）。
 * 沒有這個快取，刪完分類重新載入後，舊交易只能顯示「已刪除的分類」，
 * 分類名稱就從畫面上消失。這裡只影響顯示與編輯預填，不會讓新交易選到它。
 */
export function withRetainedCategories(
  categories: readonly Category[],
  retained: readonly Category[],
): readonly Category[] {
  if (retained.length === 0) return categories

  const knownIds = new Set(categories.map((category) => category.id))
  const missing = retained.filter((category) => !knownIds.has(category.id))
  return missing.length === 0 ? categories : [...categories, ...missing]
}

/**
 * 編輯交易時可用的分類清單。
 *
 * 新增交易只能選「未刪除」的分類；編輯時若原本的分類已被刪除，
 * 必須讓它留在選單裡，否則使用者只改備註也會被迫清掉分類。
 * 這裡只補「這一筆原本的分類」，不會把其他已刪除分類帶進選單。
 */
export function categoriesForTransactionForm(
  categories: readonly Category[],
  retained: readonly Category[],
  transaction: Transaction | null,
): readonly Category[] {
  if (transaction === null || transaction.categoryId === null) return categories

  const categoryId = transaction.categoryId
  if (categories.some((category) => category.id === categoryId)) return categories

  const retainedCategory = retained.find((category) => category.id === categoryId)
  if (retainedCategory !== undefined) return [...categories, retainedCategory]

  // 連快取都沒有（例如冷啟動後才第一次編輯）：用明確的替身保留 categoryId，
  // 不讓儲存時默默清掉它；名稱直接寫「已刪除的分類」，不假裝是原分類。
  return [
    ...categories,
    {
      id: categoryId,
      coupleId: transaction.coupleId,
      ledgerId: transaction.ledgerId,
      name: '已刪除的分類',
      kind: transaction.kind === 'income' ? 'income' : 'expense',
      icon: null,
      color: null,
      parentId: null,
    },
  ]
}

/**
 * 交易表單可選的錢包。
 *
 * 新增交易：只列未歸檔錢包（§7.3-6）。
 * 編輯交易：若原本的錢包已歸檔，仍把它加回選單，否則只改備註也會被迫換錢包。
 */
export function walletsForTransactionForm(
  wallets: readonly Wallet[],
  transaction: Transaction | null,
): readonly Wallet[] {
  const active = activeWallets(wallets)
  if (transaction === null) return active
  if (active.some((wallet) => wallet.id === transaction.walletId)) return active

  const currentWallet = wallets.find((wallet) => wallet.id === transaction.walletId)
  return currentWallet === undefined ? active : [...active, currentWallet]
}
