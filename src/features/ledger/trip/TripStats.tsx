import { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Category, Transaction } from '../../../data/repos/types'
import { summariseMonth } from '../../../lib/ledger/summary'
import { formatMinor } from '../../../lib/money'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatDateShort, formatPercent } from './format'
import { categoryShareRows, dailySpendRows, reportableExpenses, totalExpenseMinor } from './math'

/**
 * 旅行統計（PROJECT.md §4.2.3「旅行詳情頁」：總額、分類佔比、每日趨勢）。
 *
 * - 總支出與分類／每日趨勢都是「全額」（兩人合計），因為旅行帳本兩人共用。
 * - 「我的份額」用 lib/ledger/summary 的 summariseMonth 計算（含分攤與尾數規則），
 *   不自己再加總一次，避免兩套規則。
 */

interface TripStatsProps {
  readonly transactions: readonly Transaction[]
  readonly categories: readonly Category[]
  readonly settlementCurrency: string
  readonly viewerUserId: string
}

export function TripStats({
  transactions,
  categories,
  settlementCurrency,
  viewerUserId,
}: TripStatsProps) {
  const expenses = useMemo(() => reportableExpenses(transactions), [transactions])
  const totalMinor = useMemo(() => totalExpenseMinor(transactions), [transactions])
  const myShareMinor = useMemo(
    () => summariseMonth({ transactions, viewerUserId }).expenseMinor,
    [transactions, viewerUserId],
  )
  const categoryRows = useMemo(
    () => categoryShareRows(transactions, categories),
    [transactions, categories],
  )
  const dailyRows = useMemo(() => dailySpendRows(transactions), [transactions])

  const hasExpenses = expenses.length > 0

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>旅行統計</Text>
        <Text style={styles.subtitle}>旅行帳本不併入月度收支（§4.2.6），但會扣對應錢包餘額。</Text>
      </View>

      <View style={styles.statRow}>
        <View style={styles.statCell}>
          <Text style={styles.statLabel}>總支出</Text>
          <Text style={styles.statValue}>{formatMinor(totalMinor, settlementCurrency)}</Text>
        </View>
        <View style={styles.statCell}>
          <Text style={styles.statLabel}>我的份額</Text>
          <Text style={styles.statValue}>{formatMinor(myShareMinor, settlementCurrency)}</Text>
        </View>
        <View style={styles.statCell}>
          <Text style={styles.statLabel}>支出筆數</Text>
          <Text style={styles.statValue}>{expenses.length}</Text>
        </View>
      </View>

      {!hasExpenses ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>還沒有支出；新增第一筆後，分類佔比與每日趨勢會出現在這裡。</Text>
        </View>
      ) : (
        <>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>分類佔比</Text>
            {categoryRows.map((row) => (
              <View key={row.categoryId ?? 'uncategorized'} style={styles.barBlock}>
                <View style={styles.barHeader}>
                  <Text style={styles.barLabel} numberOfLines={1}>
                    {row.name}
                  </Text>
                  <Text style={styles.barMeta}>
                    {formatPercent(row.ratio)}・{formatMinor(row.amountMinor, settlementCurrency)}
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[styles.fill, { width: `${Math.round(row.ratio * 100)}%` }]}
                  />
                </View>
              </View>
            ))}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>每日趨勢</Text>
            {dailyRows.length === 0 ? (
              <Text style={styles.hint}>沒有可顯示的每日支出。</Text>
            ) : (
              dailyRows.map((row) => (
                <View key={row.date} style={styles.barBlock}>
                  <View style={styles.barHeader}>
                    <Text style={styles.barLabel}>{formatDateShort(row.date)}</Text>
                    <Text style={styles.barMeta}>
                      {formatMinor(row.amountMinor, settlementCurrency)}
                    </Text>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[styles.fill, { width: `${Math.round(row.ratio * 100)}%` }]}
                    />
                  </View>
                </View>
              ))
            )}
          </View>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  header: { gap: spacing.xs },
  title: { ...text.title },
  subtitle: { ...text.caption },
  statRow: { flexDirection: 'row', gap: spacing.md },
  statCell: { flex: 1, gap: spacing.xs },
  statLabel: { ...text.caption },
  statValue: { ...text.bodyLarge, fontWeight: '700' },
  section: { gap: spacing.sm, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  sectionTitle: { ...text.bodyLarge, fontWeight: '600' },
  barBlock: { gap: spacing.xs },
  barHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  barLabel: { ...text.body, flex: 1 },
  barMeta: { ...text.caption },
  track: {
    height: 8,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
  empty: {
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
  },
  emptyText: { ...text.caption, textAlign: 'center' },
  hint: { ...text.caption },
})
