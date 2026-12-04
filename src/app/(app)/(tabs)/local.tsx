import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'

import type { Minor } from '../../../lib/money'
import type { Category, Transaction, Wallet } from '../../../data/repos/types'
import { walletRepo } from '../../../data/repos/wallets'
import { walletBalanceMinor } from '../../../lib/ledger/balance'
import { summariseMonth } from '../../../lib/ledger/summary'
import { CategoryManager } from '../../../features/ledger/local/CategoryManager'
import { ExportSheet } from '../../../features/ledger/local/ExportSheet'
import { GoalList } from '../../../features/ledger/local/GoalList'
import { ReconcileSheet } from '../../../features/ledger/local/ReconcileSheet'
import { TransactionForm } from '../../../features/ledger/local/TransactionForm'
import { WalletForm } from '../../../features/ledger/local/WalletForm'
import { EmptyState } from '../../../features/ledger/local/components/EmptyState'
import { MoneyRow } from '../../../features/ledger/local/components/MoneyRow'
import { SectionCard } from '../../../features/ledger/local/components/SectionCard'
import { StatusBanner } from '../../../features/ledger/local/components/StatusBanner'
import { SummaryCard } from '../../../features/ledger/local/components/SummaryCard'
import { ToggleRow } from '../../../features/ledger/local/components/ToggleRow'
import { TransactionRow } from '../../../features/ledger/local/components/TransactionRow'
import { WalletRow } from '../../../features/ledger/local/components/WalletRow'
import { mutationErrorMessage } from '../../../features/ledger/local/errors'
import {
  currentMonthKey,
  formatDayHeading,
  formatMonthKeyTitle,
  shiftMonthKey,
  todayDateKey,
} from '../../../features/ledger/local/format'
import {
  categoryLabel,
  categoryMap,
  displayCurrencyOf,
  groupTransactionsByDate,
  hasMixedWalletCurrency,
  sortedWallets,
  transactionsInMonth,
  walletLabel,
  walletMap,
  withRetainedCategories,
  withoutTripLedger,
} from '../../../features/ledger/local/select'
import { useLocalLedger } from '../../../features/ledger/local/useLocalLedger'
import { useAuth } from '../../../features/auth/AuthProvider'
import { Button } from '../../../ui/components/Button'
import { Loading } from '../../../ui/components/Loading'
import { MonthPicker } from '../../../ui/components/MonthPicker'
import { Screen } from '../../../ui/components/Screen'
import { usePeopleNames } from '../../../ui/hooks/usePeopleNames'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 本地分頁 — 我的月度頁（PROJECT.md §4.2.1、§4.2.2、§4.2.6、§4.2.7）。
 *
 * 這個畫面**只有我的個人帳本**：進入即確定帳本，沒有「切換到對方帳本」這種東西
 * （對方帳本在資料庫層就看不到，§4.2.8）。共同的花費是那些標成「算兩人」的交易。
 *
 * 資料來源的語意（重要）：
 * `transactionRepo.listByRange` 回傳的是「我的帳本 ∪ 我可見的 couple 交易」，
 * 所以清單會包含**對方付的共同交易**（正確：分攤交給 summariseMonth 算，
 * 畫面不加總，否則會重複計算）與**旅行帳本的交易**（依 §4.2.6 的開關決定併不併入）。
 *
 * 畫面結構：
 * 1. 標題與「新增」；月份切換（‹ 2026 年 12 月 ›）＋「本月」
 * 2. 摘要卡：本月收入／支出／結餘 — 數字全部來自 summariseMonth，畫面不加總
 * 3. 「旅行是否計入本月」開關（§4.2.6，預設關；開啟＝把旅行帳本交易一併算入）
 * 4. 共同支出：我付／對方付／我的份額（summariseMonth 的 sharedPaidBy*）
 * 5. 錢包清單（餘額由 walletBalanceMinor 算，不讓使用者手改；可對帳／歸檔）。
 *    對帳只建立調整分錄（§7.3-3），不直接改餘額。
 * 6. 本月交易：依日期分組，顯示分類、備註、金額與共同／私人標記；
 *    點一列可編輯或刪除（轉帳唯讀、只能刪除這一腿，見 TransactionForm）
 * 7. 存錢目標（GoalList；可存入／提出，進度由 savedMinor ÷ targetMinor 算）
 * 8. 分類管理（可新增／刪除；刪除是軟刪除，既有交易保留分類連結）
 * 9. 下拉重新整理；載入中、錯誤、空狀態都有明確畫面
 *
 * 金額一律經 lib/money.formatMinor，不自己除 100（§7.3-4：JPY／KRW 是 0 位）。
 */

type ModalState =
  | { readonly kind: 'transaction'; readonly transaction: Transaction | null }
  | { readonly kind: 'wallet'; readonly wallet: Wallet | null }
  | { readonly kind: 'reconcile'; readonly wallet: Wallet }
  | { readonly kind: 'categories' }
  | { readonly kind: 'export' }

export default function LocalScreen() {
  const { session } = useAuth()
  const viewerUserId = session?.user.id ?? null
  const people = usePeopleNames(viewerUserId)

  const [monthKey, setMonthKey] = useState<string>(() => currentMonthKey())
  /** 年月選擇器（2026-12-03：與日曆頁一致，用滾輪選而不是只按 ‹ ›） */
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  /** §4.2.6：預設關（旅行帳本獨立統計）；換月時保留這個選擇。 */
  const [travelIncluded, setTravelIncluded] = useState(false)
  const [modal, setModal] = useState<ModalState | null>(null)
  /**
   * 本次使用期間看過、之後被軟刪除的分類。
   * 用途只有一個：讓既有交易在刪除分類後仍顯示原名稱（§7.3-6 不可孤兒化）。
   */
  const [retainedCategories, setRetainedCategories] = useState<readonly Category[]>([])
  /** 錢包歸檔中的 id；避免同一時間重複送出。 */
  const [archivingWalletId, setArchivingWalletId] = useState<string | null>(null)
  /** 列內操作（歸檔等）的錯誤；與載入錯誤分開顯示。 */
  const [actionError, setActionError] = useState<string | null>(null)

  const { status, data, error, refreshing, reload } = useLocalLedger()

  /**
   * 回到這個分頁就重新載入（2026-12-03）。
   *
   * 為什麼需要：在「日曆」快速記一筆之後切回本地頁，清單還是舊的——
   * 因為這個畫面只在掛載時載入一次。第一次 focus 不重載（掛載時已經載過）。
   * 用 ref 保存 reload，避免它的 identity 變動造成重複觸發。
   */
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const peopleReloadRef = useRef(people.reload)
  peopleReloadRef.current = people.reload
  const firstFocus = useRef(true)
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false
        return
      }
      reloadRef.current('refresh')
      // 在設定頁改完名稱後回到本地頁，共同支出標籤才會更新（2026-12-04）。
      peopleReloadRef.current()
    }, []),
  )

  const wallets = data?.wallets ?? EMPTY_WALLETS
  const categories = data?.categories ?? EMPTY_CATEGORIES
  const allTransactions = data?.transactions ?? EMPTY_TRANSACTIONS
  const tripLedgerIds = data?.tripLedgerIds ?? EMPTY_TRIP_LEDGER_IDS

  /**
   * 本月交易：只做「挑出這個月」與排序，不做任何金額加總。
   * 月結與餘額各自交給 lib/ledger/summary.ts 與 lib/ledger/balance.ts。
   *
   * 資料來源（見 useLocalLedger）：我的帳本 ∪ 對方標成「算兩人」的 ∪ 旅行帳本。
   * 旅行帳本的交易依 §4.2.6 的開關決定要不要併入；預設關＝排除。
   */
  const monthAllTransactions = useMemo(
    () => transactionsInMonth(allTransactions, monthKey),
    [allTransactions, monthKey],
  )

  const monthTransactions = useMemo(
    () =>
      travelIncluded ? monthAllTransactions : withoutTripLedger(monthAllTransactions, tripLedgerIds),
    [monthAllTransactions, travelIncluded, tripLedgerIds],
  )

  const summary = useMemo(
    () => summariseMonth({ transactions: monthTransactions, viewerUserId: viewerUserId ?? '' }),
    [monthTransactions, viewerUserId],
  )

  const transactionGroups = useMemo(
    () => groupTransactionsByDate(monthTransactions),
    [monthTransactions],
  )

  const sortedWalletList = useMemo(() => sortedWallets(wallets), [wallets])
  /**
   * 顯示用分類：已軟刪除的分類由 retainedCategories 補回。
   * 只影響交易列的名稱與編輯預填，不影響「新交易」選單（那裡仍用未刪除的 categories）。
   */
  const categoriesForDisplay = useMemo(
    () => withRetainedCategories(categories, retainedCategories),
    [categories, retainedCategories],
  )
  const categoryById = useMemo(() => categoryMap(categoriesForDisplay), [categoriesForDisplay])
  const walletById = useMemo(() => walletMap(wallets), [wallets])

  /**
   * 每個錢包的餘額：期初 + 所有交易（不是只有本月）。
   *
   * 這裡刻意傳**未篩選**的 allTransactions：旅行消費不管「旅行計入」開關怎麼設，
   * 錢真的花了，餘額就必須正確（§4.2.6）。walletBalanceMinor 只累加屬於這個
   * 錢包的交易，所以對方錢包／旅行錢包不會被算進來。
   */
  const walletBalances = useMemo(() => {
    const balances = new Map<string, Minor>()
    for (const wallet of wallets) {
      balances.set(wallet.id, walletBalanceMinor(wallet, allTransactions))
    }
    return balances
  }, [wallets, allTransactions])

  const displayCurrency = useMemo(() => displayCurrencyOf(wallets), [wallets])
  const mixedCurrency = useMemo(() => hasMixedWalletCurrency(wallets), [wallets])
  const isCurrentMonth = monthKey === currentMonthKey()

  /**
   * 共同支出三列。
   *
   * summariseMonth 的 sharedPaidByMe／sharedPaidByOther 是「我承擔的份額」，
   * 依「誰付的」分開列出；兩者相加就是我的份額合計。
   * 這裡只是把兩個已算好的數字合成一列顯示，不是報表計算。
   */
  const mySharedShareMinor = summary.sharedPaidByMeMinor + summary.sharedPaidByOtherMinor
  const hasSharedActivity =
    summary.sharedPaidByMeMinor !== 0 || summary.sharedPaidByOtherMinor !== 0

  const summaryHint = travelIncluded
    ? '已併入旅行帳本的支出（以我的份額計）；轉帳與未確認的 OCR 不計入。'
    : mixedCurrency
      ? '錢包混用多種幣別：總額是名目相加，尚未換算（匯率屬 M3）。'
      : '旅行支出不計入（§4.2.6 預設關）；轉帳與未確認的 OCR 也不計入。'

  const defaultTransactionDate = isCurrentMonth ? todayDateKey() : `${monthKey}-01`

  /**
   * 交易列的「錢包」與「分類」名稱。
   *
   * 清單可能含對方記的共同交易（分類屬於對方私人帳本，我看不到名稱）
   * 與旅行帳本的交易（分類／錢包都屬於該旅行帳本），所以要分別標示，
   * 不能一律顯示「找不到的錢包」或「已刪除的分類」。
   */
  function walletNameOf(transaction: Transaction): string {
    if (tripLedgerIds.has(transaction.ledgerId)) return '旅行錢包'
    if (transaction.payerUserId !== viewerUserId) return `${people.partnerName}錢包`
    return walletLabel(transaction.walletId, walletById)
  }

  function categoryNameOf(transaction: Transaction): string | null {
    if (tripLedgerIds.has(transaction.ledgerId)) return '旅行記帳'
    if (transaction.payerUserId !== viewerUserId) return null
    return categoryLabel(transaction.categoryId, categoryById)
  }


  /**
   * 點交易列 → 開同一個 TransactionForm 的編輯模式。
   *
   * 只有「我的個人帳本、我付的」交易能在這裡編輯：對方記的共同交易，
   * 其錢包與分類屬於對方的個人帳本（§4.2.8 我看不到），旅行帳本則屬該次旅行。
   * 這兩種不假裝可編輯，明確告訴使用者去哪裡處理。
   */
  function openTransactionEditor(transaction: Transaction) {
    if (tripLedgerIds.has(transaction.ledgerId)) {
      Alert.alert(
        '旅行帳本的交易',
        '這筆交易屬於旅行帳本，請到「旅行」分頁查看與處理（M3）；本地月度頁只做個人帳本。',
      )
      return
    }

    if (transaction.payerUserId !== viewerUserId) {
      Alert.alert(
        `${people.partnerName}記的共同交易`,
        `這筆交易記在${people.partnerName}的個人帳本，錢包與分類對你不可見，因此不能在這裡修改；請在${people.partnerName}的裝置上調整。`,
      )
      return
    }

    setModal({ kind: 'transaction', transaction })
  }

  function openTransactionForm() {
    setModal({ kind: 'transaction', transaction: null })
  }

  /** 歸檔／取消歸檔（§7.3-6）；成功後重新載入，讓新交易選單與列表同步。 */
  async function toggleWalletArchived(wallet: Wallet): Promise<void> {
    if (archivingWalletId !== null) return

    setArchivingWalletId(wallet.id)
    setActionError(null)

    try {
      await walletRepo.setArchived(wallet.id, !wallet.archived, wallet.version)
      reload('refresh')
    } catch (caught) {
      setActionError(mutationErrorMessage(wallet.archived ? '取消歸檔' : '歸檔', caught))
    } finally {
      setArchivingWalletId(null)
    }
  }

  /** 分類刪除成功後，把物件留在本機顯示快取，讓既有交易仍看得到名稱。 */
  function handleCategoryDeleted(category: Category) {
    setRetainedCategories((previous) =>
      previous.some((item) => item.id === category.id) ? previous : [...previous, category],
    )
  }

  if (viewerUserId === null) {
    return (
      <Screen testID="local-screen">
        <View style={styles.stateBlock}>
          <Text style={styles.stateTitle}>尚未登入</Text>
          <Text style={styles.stateBody}>個人帳本只有本人看得到，請先登入。</Text>
        </View>
      </Screen>
    )
  }

  return (
    <Screen testID="local-screen">
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.title}>本地</Text>
            <Text style={styles.subtitle}>
              我的月度頁：只有我的帳本；標成「算兩人」的交易另一半才看得到。
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Button
              label="匯出"
              variant="secondary"
              onPress={() => setModal({ kind: 'export' })}
              style={styles.exportButton}
              testID="open-export-sheet"
            />
            <Button label="＋ 新增" onPress={openTransactionForm} style={styles.addButton} />
          </View>
        </View>

        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上個月"
            hitSlop={hitSlop}
            onPress={() => setMonthKey((current) => shiftMonthKey(current, -1))}
            style={styles.monthArrow}
          >
            <Text style={styles.monthArrowText}>‹</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`選擇年月，目前是 ${formatMonthKeyTitle(monthKey)}`}
            hitSlop={hitSlop}
            onPress={() => setMonthPickerOpen(true)}
            style={styles.monthTitleButton}
          >
            <Text style={styles.monthTitle}>{formatMonthKeyTitle(monthKey)}</Text>
            <Text style={styles.monthTitleChevron}>▾</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="下個月"
            hitSlop={hitSlop}
            onPress={() => setMonthKey((current) => shiftMonthKey(current, 1))}
            style={styles.monthArrow}
          >
            <Text style={styles.monthArrowText}>›</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="回到本月"
            onPress={() => setMonthKey(currentMonthKey())}
            style={styles.thisMonthButton}
          >
            <Text style={styles.thisMonthLabel}>本月</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => reload('refresh')}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {status === 'loading' ? (
          <Loading label="讀取帳本中…" />
        ) : status === 'error' || data === null ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>讀取帳本失敗</Text>
            <Text style={styles.stateBody}>{error ?? '請稍後再試。'}</Text>
            <Button label="重新載入" onPress={() => reload('initial')} />
          </View>
        ) : (
          <>
            {error === null ? null : (
              <StatusBanner message={error} onRetry={() => reload('refresh')} />
            )}

            {actionError === null ? null : (
              <StatusBanner
                message={actionError}
                onRetry={() => {
                  setActionError(null)
                  reload('refresh')
                }}
              />
            )}

            <SummaryCard
              monthTitle={formatMonthKeyTitle(monthKey)}
              transactionCount={summary.transactionCount}
              incomeMinor={summary.incomeMinor}
              expenseMinor={summary.expenseMinor}
              netMinor={summary.netMinor}
              currency={displayCurrency}
              hint={summaryHint}
            />

            <View style={styles.toggleBlock}>
              <ToggleRow
                label="旅行計入本月"
                description="預設關：旅行帳本獨立統計（§4.2.6）。開啟後會把旅行帳本的支出按「我的份額」併入上面的總額；錢包餘額不論開關都已計入實際花費。"
                value={travelIncluded}
                onValueChange={setTravelIncluded}
              />
              <Text style={styles.notice}>
                {travelIncluded
                  ? '上面的總額已包含旅行帳本的金額；旅行明細與結算在「旅行」分頁（M3）。'
                  : '旅行帳本獨立統計，上面的總額不含旅行支出；旅行明細在「旅行」分頁（M3）。'}
              </Text>
            </View>

            <SectionCard
              title="共同支出"
              subtitle="本月標成「算兩人」的交易（只顯示統計，不做誰欠誰結算）"
            >
              {hasSharedActivity ? (
                <>
                  <MoneyRow
                    label={`${people.viewerName}付的共同支出`}
                    amountMinor={summary.sharedPaidByMeMinor}
                    currency={displayCurrency}
                    note="我的份額"
                  />
                  <MoneyRow
                    label={`${people.partnerName}付的共同支出`}
                    amountMinor={summary.sharedPaidByOtherMinor}
                    currency={displayCurrency}
                    note="我的份額"
                  />
                  <MoneyRow
                    label="我的份額合計"
                    amountMinor={mySharedShareMinor}
                    currency={displayCurrency}
                    strong
                  />
                  <Text style={styles.caption}>
                    summariseMonth 只提供「我承擔的份額」，所以前兩列不是
                    {people.partnerName}實際付了多少全額；共同支出不做結算（§4.2.2、Q28）。
                  </Text>
                </>
              ) : (
                <EmptyState
                  compact
                  title="本月沒有共同支出"
                  body="記帳時把分攤改成「算兩人」，就會出現在這裡，另一半也看得到。"
                />
              )}
            </SectionCard>

            <SectionCard
              title="錢包"
              subtitle="餘額＝期初 + 所有交易；點名稱可編輯，右側按鈕可對帳或歸檔。對帳會建立調整分錄，不會直接改餘額。歸檔後仍保留歷史交易，新交易則不會再選到它。"
              action={{
                label: '新增錢包',
                onPress: () => setModal({ kind: 'wallet', wallet: null }),
              }}
            >
              {sortedWalletList.length === 0 ? (
                <EmptyState
                  compact
                  title="還沒有錢包"
                  body="先建立現金、銀行或信用卡錢包，才能開始記帳。"
                  actionLabel="新增第一個錢包"
                  onAction={() => setModal({ kind: 'wallet', wallet: null })}
                />
              ) : (
                sortedWalletList.map((wallet) => (
                  <WalletRow
                    key={wallet.id}
                    wallet={wallet}
                    balanceMinor={walletBalances.get(wallet.id) ?? wallet.openingBalanceMinor}
                    onPress={(target) => setModal({ kind: 'wallet', wallet: target })}
                    onReconcile={(target) => setModal({ kind: 'reconcile', wallet: target })}
                    onToggleArchived={(target) => {
                      void toggleWalletArchived(target)
                    }}
                    archivedBusy={archivingWalletId === wallet.id}
                    archiveDisabled={archivingWalletId !== null}
                  />
                ))
              )}
            </SectionCard>

            <SectionCard
              title="本月交易"
              subtitle="依日期分組；點一列可編輯或刪除，共同交易兩人都看得到"
              action={{ label: '分類管理', onPress: () => setModal({ kind: 'categories' }) }}
            >
              {transactionGroups.length === 0 ? (
                <EmptyState
                  compact
                  title="本月還沒有交易"
                  body="按右上角「＋ 新增」記第一筆；記完會立即更新上面的月結。"
                  actionLabel="新增交易"
                  onAction={openTransactionForm}
                />
              ) : (
                transactionGroups.map((group, groupIndex) => (
                  <View key={group.dateKey} style={styles.group}>
                    {groupIndex === 0 ? null : <View style={styles.divider} />}
                    <Text style={styles.groupTitle}>{formatDayHeading(group.dateKey)}</Text>
                    {group.transactions.map((transaction) => (
                      <TransactionRow
                        key={transaction.id}
                        transaction={transaction}
                        categoryName={categoryNameOf(transaction)}
                        walletName={walletNameOf(transaction)}
                        onPress={openTransactionEditor}
                      />
                    ))}
                  </View>
                ))
              )}
            </SectionCard>

            <GoalList
              ledgerId={data.ledger.id}
              goals={data.goals}
              defaultCurrency={displayCurrency}
              onChanged={() => reload('refresh')}
              viewerLabel={people.viewerName}
              partnerLabel={people.partnerName}
            />

            <Text style={styles.caption}>
              我的個人帳本只有我看得到（§4.2.8）；「算兩人」的交易只存一筆，兩邊各自按分攤計算（§7.3-13）。
            </Text>
          </>
        )}
      </ScrollView>

      {modal?.kind === 'transaction' && data !== null ? (
        <TransactionForm
          ledgerId={data.ledger.id}
          wallets={data.wallets}
          categories={data.categories}
          retainedCategories={retainedCategories}
          defaultCurrency={displayCurrency}
          defaultDate={defaultTransactionDate}
          transaction={modal.transaction}
          viewerUserId={viewerUserId}
          onCancel={() => setModal(null)}
          onSaved={() => {
            setModal(null)
            reload('refresh')
          }}
        />
      ) : null}

      {modal?.kind === 'wallet' && data !== null ? (
        <WalletForm
          ledgerId={data.ledger.id}
          wallet={modal.wallet}
          defaultCurrency={displayCurrency}
          onCancel={() => setModal(null)}
          onSaved={() => {
            setModal(null)
            reload('refresh')
          }}
        />
      ) : null}

      {modal?.kind === 'reconcile' && data !== null ? (
        <ReconcileSheet
          ledgerId={data.ledger.id}
          wallet={modal.wallet}
          computedMinor={
            walletBalances.get(modal.wallet.id) ?? modal.wallet.openingBalanceMinor
          }
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null)
            reload('refresh')
          }}
        />
      ) : null}

      {modal?.kind === 'categories' && data !== null ? (
        <CategoryManager
          ledgerId={data.ledger.id}
          categories={data.categories}
          onClose={() => setModal(null)}
          onChanged={() => reload('refresh')}
          onDeleted={handleCategoryDeleted}
        />
      ) : null}

      {/*
        匯出（M3.3，2026-12-03）：入口在標題列。
        只做「讀取 + 產生 CSV + 分享」，不改任何資料，所以成功後不必 reload。
      */}
      {modal?.kind === 'export' && data !== null ? (
        <ExportSheet
          ledger={data.ledger}
          currency={displayCurrency}
          viewerUserId={viewerUserId}
          onClose={() => setModal(null)}
        />
      ) : null}

      <MonthPicker
        visible={monthPickerOpen}
        year={Number(monthKey.slice(0, 4))}
        monthIndex={Number(monthKey.slice(5, 7)) - 1}
        onCancel={() => setMonthPickerOpen(false)}
        onConfirm={(year, monthIndex) => {
          setMonthKey(`${year}-${String(monthIndex + 1).padStart(2, '0')}`)
          setMonthPickerOpen(false)
        }}
      />
    </Screen>
  )
}

const EMPTY_WALLETS: readonly Wallet[] = []
const EMPTY_CATEGORIES: readonly Category[] = []
const EMPTY_TRANSACTIONS: readonly Transaction[] = []
const EMPTY_TRIP_LEDGER_IDS: ReadonlySet<string> = new Set()

const styles = StyleSheet.create({
  header: { gap: spacing.md, paddingTop: spacing.lg, paddingBottom: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  titleBlock: { flex: 1, gap: spacing.xs },
  title: { ...text.heading },
  subtitle: { ...text.caption },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  exportButton: { minHeight: 40, paddingHorizontal: spacing.md },
  addButton: { minHeight: 40, paddingHorizontal: spacing.md },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  monthArrow: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
  },
  monthArrowText: { ...text.title, color: colors.primary },
  monthTitle: { ...text.title, textAlign: 'center' },
  monthTitleButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  monthTitleChevron: { ...text.caption, color: colors.textMuted },
  thisMonthButton: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  thisMonthLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1, gap: spacing.lg, paddingBottom: spacing.xxl },
  stateBlock: {
    flex: 1,
    minHeight: 320,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xxxl,
  },
  stateTitle: { ...text.title },
  stateBody: { ...text.caption, textAlign: 'center' },
  toggleBlock: { gap: spacing.xs },
  notice: { ...text.caption, paddingHorizontal: spacing.xs },
  caption: { ...text.caption },
  group: { gap: spacing.xs },
  groupTitle: { ...text.caption, fontWeight: '700', color: colors.textMuted },
  divider: { height: 1, marginVertical: spacing.xs, backgroundColor: colors.border },
})
