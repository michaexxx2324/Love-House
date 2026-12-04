import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Category, Transaction } from '../../../data/repos/types'
import { formatMinor } from '../../../lib/money'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatDateHeading, formatRate } from './format'

/**
 * 旅行支出明細（PROJECT.md §4.2.3「旅行詳情頁」：該旅行的交易列表）。
 *
 * 依日期分組、新到舊。每列顯示分類、備註、誰付、分攤方式，
 * 以及原幣金額（外幣時）與結算幣別金額。
 *
 * 可見性交給 RLS（§4.2.8）：旅行帳本兩人共用，這裡不做任何過濾；
 * 只把轉帳排掉（旅行帳本不該有轉帳，但避免任何來源弄髒畫面）。
 *
 * 點一列 → 交給呼叫方開編輯表單（§4.2.3「事後微調」）；
 * 只有支出列可點，收入或轉帳列保持唯讀，避免把別的類型改成支出。
 */

interface TripExpenseListProps {
  readonly transactions: readonly Transaction[]
  readonly categories: readonly Category[]
  readonly settlementCurrency: string
  readonly viewerUserId: string
  /** 點支出列 → 編輯模式；未提供或非支出列時不可點 */
  readonly onPressExpense?: (transaction: Transaction) => void
}

interface DayGroup {
  readonly date: string
  readonly transactions: readonly Transaction[]
}

function attributionLabel(transaction: Transaction, viewerUserId: string): string {
  if (transaction.attribution === 'self') {
    return transaction.payerUserId === viewerUserId ? '只算我' : '對方私人'
  }
  const payerPercent = Math.round(transaction.splitRatio * 100)
  return transaction.payerUserId === viewerUserId
    ? `算兩人・我 ${payerPercent}%`
    : `算兩人・對方 ${payerPercent}%`
}

export function TripExpenseList({
  transactions,
  categories,
  settlementCurrency,
  viewerUserId,
  onPressExpense,
}: TripExpenseListProps) {
  const categoryNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const category of categories) map.set(category.id, category.name)
    return map
  }, [categories])

  const groups = useMemo<readonly DayGroup[]>(() => {
    const byDate = new Map<string, Transaction[]>()
    for (const transaction of transactions) {
      if (transaction.kind === 'transfer') continue
      const bucket = byDate.get(transaction.occurredOn) ?? []
      bucket.push(transaction)
      byDate.set(transaction.occurredOn, bucket)
    }

    return [...byDate.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([date, items]) => ({
        date,
        transactions: [...items].sort((a, b) =>
          a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
        ),
      }))
  }, [transactions])

  if (groups.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>還沒有支出</Text>
        <Text style={styles.emptyText}>按「新增支出」記下第一筆旅費。</Text>
      </View>
    )
  }

  return (
    <View style={styles.wrapper}>
      {groups.map((group) => (
        <View key={group.date} style={styles.group}>
          <View style={styles.groupHeader}>
            <Text style={styles.groupDate}>{formatDateHeading(group.date)}</Text>
            <Text style={styles.groupCount}>{group.transactions.length} 筆</Text>
          </View>

          {group.transactions.map((transaction) => {
            const categoryName =
              transaction.categoryId === null
                ? '未分類'
                : (categoryNames.get(transaction.categoryId) ?? '未分類')
            const isForeign = transaction.currency !== settlementCurrency
            const ocrUnconfirmed = transaction.ocrStatus === 'recognized'
            const editable =
              transaction.kind === 'expense' && onPressExpense !== undefined

            return (
              <Pressable
                key={transaction.id}
                accessibilityRole={editable ? 'button' : undefined}
                accessibilityLabel={
                  editable
                    ? `編輯支出：${categoryName}，${formatMinor(
                        transaction.baseAmountMinor,
                        settlementCurrency,
                      )}`
                    : undefined
                }
                accessibilityHint={editable ? '開啟編輯表單' : undefined}
                disabled={!editable}
                onPress={
                  editable
                    ? () => {
                        onPressExpense?.(transaction)
                      }
                    : undefined
                }
                style={({ pressed }) => [
                  styles.row,
                  pressed && editable ? styles.rowPressed : null,
                ]}
              >
                <View style={styles.content}>
                  <View style={styles.titleRow}>
                    <Text style={styles.category} numberOfLines={1}>
                      {categoryName}
                    </Text>
                    {ocrUnconfirmed ? (
                      <Text style={styles.ocrBadge}>OCR 未確認</Text>
                    ) : null}
                  </View>

                  {transaction.note !== null && transaction.note.trim().length > 0 ? (
                    <Text style={styles.note} numberOfLines={2}>
                      {transaction.note}
                    </Text>
                  ) : null}

                  <Text style={styles.meta}>
                    {transaction.payerUserId === viewerUserId ? '我付' : '對方付'}・
                    {attributionLabel(transaction, viewerUserId)}
                  </Text>

                  {isForeign ? (
                    <Text style={styles.meta}>
                      {formatMinor(transaction.amountMinor, transaction.currency)} ×{' '}
                      {formatRate(transaction.fxRate)}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.amountBlock}>
                  <Text style={styles.amount}>
                    {formatMinor(transaction.baseAmountMinor, settlementCurrency)}
                  </Text>
                  {isForeign ? (
                    <Text style={styles.amountOriginal}>
                      {formatMinor(transaction.amountMinor, transaction.currency)}
                    </Text>
                  ) : null}
                </View>

                {editable ? <Text style={styles.chevron}>›</Text> : null}
              </Pressable>
            )
          })}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.lg },
  group: { gap: spacing.sm },
  groupHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  groupDate: { ...text.bodyLarge, fontWeight: '600' },
  groupCount: { ...text.caption },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowPressed: { backgroundColor: colors.surfaceMuted },
  content: { flex: 1, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  category: { ...text.bodyLarge, flexShrink: 1 },
  ocrBadge: {
    ...text.caption,
    color: colors.warning,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '600',
  },
  note: { ...text.caption },
  meta: { ...text.caption },
  amountBlock: { alignItems: 'flex-end', gap: spacing.xs },
  amount: { ...text.bodyLarge, fontWeight: '700' },
  amountOriginal: { ...text.caption },
  chevron: { ...text.bodyLarge, color: colors.textMuted, paddingLeft: spacing.xs },
  empty: {
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  emptyTitle: { ...text.bodyLarge, fontWeight: '600' },
  emptyText: { ...text.caption, textAlign: 'center' },
})
