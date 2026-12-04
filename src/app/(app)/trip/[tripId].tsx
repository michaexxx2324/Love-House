import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'

import type { Transaction, TransactionDraft, TripDraft } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import { tripRepo } from '../../../data/repos/trips'
import { useAuth } from '../../../features/auth/AuthProvider'
import { TripExpenseForm } from '../../../features/ledger/trip/TripExpenseForm'
import { TripExpenseList } from '../../../features/ledger/trip/TripExpenseList'
import { TripForm } from '../../../features/ledger/trip/TripForm'
import { TripSettlement } from '../../../features/ledger/trip/TripSettlement'
import { TripStats } from '../../../features/ledger/trip/TripStats'
import { mutationErrorMessage } from '../../../features/ledger/trip/errors'
import {
  dateStatusOf,
  formatDateRange,
  formatRate,
  statusLabel,
  todayDateKey,
} from '../../../features/ledger/trip/format'
import { totalExpenseMinor } from '../../../features/ledger/trip/math'
import { settleTrip } from '../../../features/ledger/trip/settlement'
import { useTripDetail } from '../../../features/ledger/trip/useTripDetail'
import { formatMinor } from '../../../lib/money'
import { Button } from '../../../ui/components/Button'
import { Loading } from '../../../ui/components/Loading'
import { Screen } from '../../../ui/components/Screen'
import { usePeopleNames } from '../../../ui/hooks/usePeopleNames'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 旅行詳情 — 某一趟旅行的記帳頁（PROJECT.md §4.2.3、§4.2.4、§4.2.7）。
 *
 * 畫面結構：
 * 1. 返回列（固定）
 * 2. 旅行資訊卡：名稱／地點／起訖日／狀態／結算幣別／匯率模式／預算
 * 3. 旅行統計：總支出、我的份額、分類佔比、每日趨勢
 * 4. 旅行結算：兩人各付多少、誰欠誰
 * 5. 支出明細（依日期分組；點支出列 → 編輯）
 * 6. 新增／編輯支出（TripExpenseForm）、編輯旅行（TripForm）
 *
 * 事後微調（§4.2.3、§6.2）：
 * - 旅行沒有 version，`tripRepo.update(tripId, draft)` 不做樂觀鎖；
 *   特別處理「原本沒有結束日 → 編輯時補上」的路徑，補上後由日期判斷狀態。
 * - 交易有 version：更新／軟刪除都帶讀取時的版本；衝突一律翻成中文，
 *   不自動覆蓋。成功後呼叫 `useTripDetail.reload`，統計與結算一起重算。
 *
 * 資料全部來自旅行帳本；可見性由 RLS 處理（§4.2.8），這裡不做前端過濾。
 * 旅行消費不計入月度收支（§4.2.6）是資料層規則，畫面只呈現並加註說明。
 */
export default function TripDetailScreen() {
  const { tripId } = useLocalSearchParams<{ tripId?: string }>()
  const { session } = useAuth()
  const viewerUserId = session?.user.id ?? null
  const people = usePeopleNames(viewerUserId)
  const detail = useTripDetail(typeof tripId === 'string' ? tripId : undefined)

  const [today] = useState(() => todayDateKey())
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [tripFormOpen, setTripFormOpen] = useState(false)
  const [tripSubmitting, setTripSubmitting] = useState(false)
  const [tripFormError, setTripFormError] = useState<string | null>(null)

  const trip = detail.trip

  /** 付款人一定是自己（資料層 insert 政策），所以只列自己的、未歸檔的旅程錢包。 */
  const myWallets = useMemo(
    () =>
      viewerUserId === null
        ? []
        : detail.wallets.filter(
            (wallet) => wallet.ownerUserId === viewerUserId && !wallet.archived,
          ),
    [detail.wallets, viewerUserId],
  )

  /**
   * 編輯時的錢包清單：只列「這筆支出原本付款人」在該旅行帳本的錢包。
   * 付款人不會被改（TransactionDraft 不含 payerUserId），所以不能拿別人的錢包來改。
   * 保留目前已歸檔的原錢包，避免舊支出一打開就無法儲存。
   */
  const formWallets = useMemo(() => {
    if (editingTransaction === null) return myWallets
    const payerUserId = editingTransaction.payerUserId
    return detail.wallets.filter(
      (wallet) =>
        wallet.ownerUserId === payerUserId &&
        (!wallet.archived || wallet.id === editingTransaction.walletId),
    )
  }, [detail.wallets, editingTransaction, myWallets])

  const expenseCategories = useMemo(
    () => detail.categories.filter((category) => category.kind === 'expense'),
    [detail.categories],
  )

  const tripTotalMinor = useMemo(
    () => totalExpenseMinor(detail.transactions),
    [detail.transactions],
  )

  const settlement = useMemo(
    () => (viewerUserId === null ? null : settleTrip(detail.transactions, viewerUserId)),
    [detail.transactions, viewerUserId],
  )

  const budgetMinor = trip?.budgetMinor ?? null
  const budgetRatio =
    budgetMinor !== null && budgetMinor > 0 ? tripTotalMinor / budgetMinor : null
  const overBudget = budgetMinor !== null && tripTotalMinor > budgetMinor

  function handleBack() {
    if (router.canGoBack()) {
      router.back()
      return
    }
    router.replace('/trip')
  }

  function openExpenseForm() {
    setFormError(null)
    setEditingTransaction(null)
    setExpenseOpen(true)
  }

  function openExpenseEditor(transaction: Transaction) {
    if (viewerUserId === null) return
    setFormError(null)
    setEditingTransaction(transaction)
    setExpenseOpen(true)
  }

  function closeExpenseForm() {
    if (submitting || deleting) return
    setExpenseOpen(false)
    setEditingTransaction(null)
    setFormError(null)
  }

  async function handleCreateExpense(draft: TransactionDraft): Promise<void> {
    if (trip === null) return

    setSubmitting(true)
    setFormError(null)

    try {
      await transactionRepo.create(trip.ledgerId, draft)
      setExpenseOpen(false)
      setEditingTransaction(null)
      detail.reload('refresh')
    } catch (caught) {
      setFormError(mutationErrorMessage('新增支出', caught))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdateExpense(
    transaction: Transaction,
    draft: TransactionDraft,
  ): Promise<void> {
    setSubmitting(true)
    setFormError(null)

    try {
      // 樂觀鎖：一定要帶清單讀到的那個版本（§6.2）。
      await transactionRepo.update(transaction.id, draft, transaction.version)
      setExpenseOpen(false)
      setEditingTransaction(null)
      // 重新載入統計與結算：金額、日期、分類、分攤都可能改了。
      detail.reload('refresh')
    } catch (caught) {
      setFormError(mutationErrorMessage('儲存支出', caught))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleExpenseSubmit(draft: TransactionDraft): Promise<void> {
    if (editingTransaction !== null) {
      await handleUpdateExpense(editingTransaction, draft)
      return
    }
    await handleCreateExpense(draft)
  }

  function confirmDeleteExpense(transaction: Transaction) {
    Alert.alert(
      '刪除支出',
      `確定刪除這筆 ${formatMinor(
        transaction.amountMinor,
        transaction.currency,
      )} 的支出？刪除後會從旅行統計與結算中移除。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void handleDeleteExpense(transaction)
          },
        },
      ],
    )
  }

  async function handleDeleteExpense(transaction: Transaction): Promise<void> {
    setDeleting(true)
    setFormError(null)

    try {
      // 軟刪除也帶版本：被另一邊改過就不覆蓋（§6.2）。
      await transactionRepo.softDelete(transaction.id, transaction.version)
      setExpenseOpen(false)
      setEditingTransaction(null)
      detail.reload('refresh')
    } catch (caught) {
      setFormError(mutationErrorMessage('刪除支出', caught))
    } finally {
      setDeleting(false)
    }
  }

  function handleDeleteRequest() {
    if (editingTransaction === null) return
    confirmDeleteExpense(editingTransaction)
  }

  function openTripForm() {
    setTripFormError(null)
    setTripFormOpen(true)
  }

  async function handleUpdateTrip(draft: TripDraft): Promise<void> {
    if (trip === null) return

    setTripSubmitting(true)
    setTripFormError(null)

    try {
      // trips 沒有 version 欄位：契約就是 update(tripId, draft)，不做樂觀鎖。
      await tripRepo.update(trip.id, draft)
      setTripFormOpen(false)
      detail.reload('refresh')
    } catch (caught) {
      setTripFormError(mutationErrorMessage('儲存旅行', caught))
    } finally {
      setTripSubmitting(false)
    }
  }

  const fxDescription =
    trip === null
      ? ''
      : trip.fxMode === 'fixed'
        ? trip.fixedFxRate !== null
          ? `固定匯率：1 外幣 = ${formatRate(trip.fixedFxRate)} ${trip.settlementCurrency}（可逐筆覆寫）`
          : '固定匯率：未設定；記帳時逐筆輸入匯率'
        : '即時匯率：API 尚未接入，記帳時逐筆輸入匯率'

  return (
    <Screen testID="trip-detail-screen">
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回旅行總覽"
          hitSlop={hitSlop}
          onPress={handleBack}
          style={styles.backButton}
        >
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {trip?.name ?? '旅行'}
        </Text>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        refreshControl={
          <RefreshControl
            refreshing={detail.refreshing}
            onRefresh={() => detail.reload('refresh')}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {detail.status === 'loading' ? (
          <Loading label="讀取旅行中…" />
        ) : detail.status === 'error' ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>讀取旅行失敗</Text>
            <Text style={styles.stateBody}>{detail.error ?? '請稍後再試。'}</Text>
            <Button label="重新載入" onPress={() => detail.reload('initial')} />
          </View>
        ) : detail.status === 'notFound' || trip === null ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>找不到這趟旅行</Text>
            <Text style={styles.stateBody}>{detail.error ?? '它可能已被刪除。'}</Text>
            <Button label="返回旅行總覽" onPress={handleBack} />
          </View>
        ) : (
          <>
            {detail.error !== null ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{detail.error}</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={hitSlop}
                  onPress={() => detail.reload('refresh')}
                >
                  <Text style={styles.errorBannerAction}>重試</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.card}>
              <View style={styles.infoTopRow}>
                <Text style={styles.infoTitle}>{trip.name}</Text>
                <Text
                  style={[
                    styles.statusBadge,
                    dateStatusOf(trip, today) === 'finished'
                      ? styles.finishedBadge
                      : styles.ongoingBadge,
                  ]}
                >
                  {statusLabel(dateStatusOf(trip, today))}
                </Text>
              </View>

              {trip.destination !== null && trip.destination.trim().length > 0 ? (
                <Text style={styles.infoMeta}>地點：{trip.destination}</Text>
              ) : null}

              <Text style={styles.infoMeta}>{formatDateRange(trip.startsOn, trip.endsOn)}</Text>
              {trip.endsOn === null ? (
                <Text style={styles.infoHint}>
                  尚未設定結束日，會一直顯示「進行中」；按「編輯旅行」補上即可。
                </Text>
              ) : null}
              <Text style={styles.infoMeta}>結算幣別：{trip.settlementCurrency}</Text>
              <Text style={styles.infoMeta}>{fxDescription}</Text>

              {budgetMinor !== null ? (
                <View style={styles.budgetBlock}>
                  <View style={styles.budgetHeader}>
                    <Text style={styles.infoMeta}>
                      預算 {formatMinor(budgetMinor, trip.settlementCurrency)}
                    </Text>
                    <Text
                      style={[
                        styles.budgetPercent,
                        overBudget ? styles.overText : null,
                      ]}
                    >
                      {overBudget
                        ? '超出預算'
                        : `${Math.round((budgetRatio ?? 0) * 100)}%`}
                    </Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        overBudget ? styles.barFillOver : null,
                        {
                          width: `${Math.min(
                            100,
                            Math.round((budgetRatio ?? 0) * 100),
                          )}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
              ) : null}
            </View>

            <View style={styles.actionRow}>
              <Button
                label="編輯旅行"
                variant="secondary"
                onPress={openTripForm}
                style={styles.actionButton}
              />
              <Button
                label="新增支出"
                onPress={openExpenseForm}
                disabled={viewerUserId === null}
                style={styles.actionButton}
              />
            </View>

            <TripStats
              transactions={detail.transactions}
              categories={detail.categories}
              settlementCurrency={trip.settlementCurrency}
              viewerUserId={viewerUserId ?? ''}
            />

            {settlement !== null ? (
              <TripSettlement
                settlement={settlement}
                settlementCurrency={trip.settlementCurrency}
                viewerLabel={people.viewerName}
                partnerLabel={people.partnerName}
              />
            ) : (
              <View style={styles.warningCard}>
                <Text style={styles.warningText}>
                  讀不到目前使用者，暫時無法顯示結算。
                </Text>
              </View>
            )}

            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>支出明細</Text>
                <Text style={styles.sectionCount}>{detail.transactions.length} 筆</Text>
              </View>
              <TripExpenseList
                transactions={detail.transactions}
                categories={detail.categories}
                settlementCurrency={trip.settlementCurrency}
                viewerUserId={viewerUserId ?? ''}
                onPressExpense={viewerUserId === null ? undefined : openExpenseEditor}
              />
              <Text style={styles.footnote}>點一筆支出即可編輯或刪除。</Text>
            </View>

            <Text style={styles.footnote}>
              旅行消費不計入月度收支（§4.2.6 預設關），但會扣對應錢包餘額；匯率在記帳當下寫入，
              日後變動不影響歷史帳（§4.2.4）。
            </Text>
          </>
        )}
      </ScrollView>

      {tripFormOpen && trip !== null ? (
        <TripForm
          trip={trip}
          submitting={tripSubmitting}
          serverError={tripFormError}
          onCancel={() => {
            if (!tripSubmitting) {
              setTripFormOpen(false)
              setTripFormError(null)
            }
          }}
          onSubmit={(draft) => {
            return handleUpdateTrip(draft)
          }}
        />
      ) : null}

      {expenseOpen && trip !== null && viewerUserId !== null ? (
        <TripExpenseForm
          trip={trip}
          viewerUserId={viewerUserId}
          wallets={formWallets}
          categories={expenseCategories}
          transaction={editingTransaction}
          submitting={submitting}
          deleting={deleting}
          serverError={formError}
          onCancel={closeExpenseForm}
          onRequestDelete={editingTransaction === null ? undefined : handleDeleteRequest}
          onSubmit={handleExpenseSubmit}
        />
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  backButton: { minHeight: 40, justifyContent: 'center', paddingRight: spacing.sm },
  backText: { ...text.body, color: colors.primary, fontWeight: '600' },
  headerTitle: { ...text.title, flex: 1 },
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
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorBannerText: { ...text.caption, color: colors.danger, flex: 1 },
  errorBannerAction: { ...text.caption, color: colors.danger, fontWeight: '700' },
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  infoTopRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  infoTitle: { ...text.title, flex: 1 },
  statusBadge: {
    ...text.caption,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '700',
  },
  ongoingBadge: { color: colors.primary, backgroundColor: colors.primarySoft },
  finishedBadge: { color: colors.textMuted, backgroundColor: colors.surfaceMuted },
  infoMeta: { ...text.caption },
  infoHint: { ...text.caption, color: colors.primary },
  actionRow: { flexDirection: 'row', gap: spacing.md },
  actionButton: { flex: 1 },
  budgetBlock: { gap: spacing.xs, marginTop: spacing.xs },
  budgetHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  budgetPercent: { ...text.caption, fontWeight: '600' },
  overText: { color: colors.danger },
  barTrack: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
  barFillOver: { backgroundColor: colors.danger },
  warningCard: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  warningText: { ...text.caption, color: colors.danger },
  section: { gap: spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionTitle: { ...text.title },
  sectionCount: { ...text.caption },
  footnote: { ...text.caption },
})
