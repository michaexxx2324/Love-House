import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Category, Transaction } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { notesSummary } from '../format'
import { categoryNameOf } from '../ledgerAggregate'
import type { DayLedgerSummary } from '../ledgerAggregate'
import {
  attributionLabel,
  formatLedgerCount,
  formatShareMoney,
} from '../ledgerFormat'

/**
 * 當日帳目區塊（M3.1、PROJECT.md §4.2.2、§4.2.5、§4.2.6）。
 *
 * 與上方「事件列表」分開呈現，不混在一起：
 *   - 標題「當日帳目」＋筆數
 *   - 每列：分類、備註、我的份額金額、共同／私人標記
 *   - **唯讀**：要編輯請到「本地」分頁（畫面有一句提示）
 *   - 空狀態「這天還沒有帳目」
 *   - 「＋ 記一筆」開啟快速記帳（QuickExpenseSheet）
 *
 * 金額已在 useMonthLedger 依 viewerShareMinor 算好，這裡只排版、不加總。
 */

interface DayLedgerProps {
  readonly status: 'loading' | 'ready' | 'error'
  readonly error: string | null
  readonly summary: DayLedgerSummary | undefined
  /** 我的個人帳本分類（用來顯示名稱） */
  readonly categories: readonly Category[]
  readonly onAdd: () => void
  readonly onRetry: () => void
}

export function DayLedger({
  status,
  error,
  summary,
  categories,
  onAdd,
  onRetry,
}: DayLedgerProps) {
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories],
  )

  const transactions = summary?.transactions ?? EMPTY_TRANSACTIONS
  const count = summary?.count ?? 0

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={styles.title}>當日帳目</Text>
        <Text style={styles.count}>{formatLedgerCount(count)}</Text>
      </View>

      {status === 'loading' ? (
        <View style={styles.stateCard}>
          <Text style={styles.stateText}>讀取帳目中…</Text>
        </View>
      ) : status === 'error' ? (
        <RetryNotice message={error ?? '讀取帳目失敗，請稍後再試。'} onRetry={onRetry} />
      ) : (
        <>
          {/* 已載入過資料但重新整理失敗：保留帳目，上方顯示可重試的提示。 */}
          {error === null ? null : <RetryNotice message={error} onRetry={onRetry} />}

          {transactions.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>這天還沒有帳目</Text>
            </View>
          ) : (
            <View style={styles.list}>
              {transactions.map((transaction) => (
                <DayLedgerRow
                  key={transaction.id}
                  transaction={transaction}
                  shareMinor={summary?.shareMinorByTransactionId.get(transaction.id) ?? 0}
                  categoryName={categoryNameOf(transaction.categoryId, categoryById)}
                />
              ))}
            </View>
          )}
        </>
      )}

      <Button
        label="＋ 記一筆"
        onPress={onAdd}
        disabled={status !== 'ready'}
        style={styles.addButton}
      />
      <Text style={styles.hint}>
        金額以「我的份額」計；旅行帳本不計入，混用幣別時為名目相加。要修改或刪除，請到「本地」分頁。
      </Text>
    </View>
  )
}

interface RetryNoticeProps {
  readonly message: string
  readonly onRetry: () => void
}

/** 帳目載入／重新整理失敗的提示（保留已顯示的帳目，只在上方加一條）。 */
function RetryNotice({ message, onRetry }: RetryNoticeProps) {
  return (
    <View style={styles.errorCard}>
      <Text style={styles.errorText}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={hitSlop}
        onPress={onRetry}
        style={styles.retryButton}
      >
        <Text style={styles.retryLabel}>重試</Text>
      </Pressable>
    </View>
  )
}

interface DayLedgerRowProps {
  readonly transaction: Transaction
  /** 我的份額（buildLedgerByDate 已按分攤算好） */
  readonly shareMinor: number
  readonly categoryName: string
}

function DayLedgerRow({ transaction, shareMinor, categoryName }: DayLedgerRowProps) {
  const expense = transaction.kind === 'expense'
  // 金額在 buildLedgerByDate 已按我的份額算好；這裡只負責顯示方向與顏色。
  // 唯讀列不提供 Pressable：共用交易可能屬於對方帳本（我沒有編輯權限）。
  const amountLabel = formatShareMoney(shareMinor, transaction.kind, transaction.currency)
  const note = notesSummary(transaction.note)

  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${categoryName}，${note ?? '沒有備註'}，${amountLabel}，${attributionLabel(
        transaction.attribution,
      )}`}
    >
      <View style={styles.rowContent}>
        <View style={styles.rowTitleRow}>
          <Text style={styles.category} numberOfLines={1}>
            {categoryName}
          </Text>
          <Text
            style={[
              styles.badge,
              transaction.attribution === 'shared' ? styles.sharedBadge : styles.privateBadge,
            ]}
          >
            {attributionLabel(transaction.attribution)}
          </Text>
        </View>
        {note === null ? null : (
          <Text style={styles.note} numberOfLines={2}>
            {note}
          </Text>
        )}
      </View>

      <Text style={[styles.amount, expense ? styles.amountExpense : styles.amountIncome]}>
        {amountLabel}
      </Text>
    </View>
  )
}

const EMPTY_TRANSACTIONS: readonly Transaction[] = []

const styles = StyleSheet.create({
  section: { marginTop: spacing.xl, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  title: { ...text.title },
  count: { ...text.caption },
  stateCard: {
    alignItems: 'center',
    padding: spacing.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  stateText: { ...text.caption },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...text.caption, color: colors.danger, flex: 1 },
  retryButton: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.surface,
  },
  retryLabel: { ...text.caption, color: colors.danger, fontWeight: '700' },
  emptyCard: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  emptyText: { ...text.bodyLarge, fontWeight: '600' },
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowContent: { flex: 1, gap: spacing.xs },
  rowTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  category: { ...text.bodyLarge, flexShrink: 1 },
  badge: {
    ...text.caption,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '600',
  },
  sharedBadge: { color: colors.primary, backgroundColor: colors.primarySoft },
  privateBadge: { color: colors.textMuted, backgroundColor: colors.surfaceMuted },
  note: { ...text.caption },
  amount: { ...text.bodyLarge, fontWeight: '700' },
  amountExpense: { color: colors.danger },
  amountIncome: { color: colors.success },
  addButton: { minHeight: 44 },
  hint: { ...text.caption },
})
