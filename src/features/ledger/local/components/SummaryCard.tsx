import { StyleSheet, Text, View } from 'react-native'

import type { Minor } from '../../../../lib/money'
import { colors } from '../../../../ui/tokens/colors'
import { radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import { formatMoney } from '../format'

/**
 * 月度摘要卡（PROJECT.md §4.2.2）。
 *
 * 數字全部來自 lib/ledger/summary.ts 的 summariseMonth，**這裡不做任何加總**
 * （§4.2.2「共同支出只顯示統計」、§8「報表規則與資料分離」）。
 */

interface SummaryCardProps {
  readonly monthTitle: string
  readonly transactionCount: number
  readonly incomeMinor: Minor
  readonly expenseMinor: Minor
  readonly netMinor: Minor
  readonly currency: string
  /** 例如「轉帳不計入收支」或「錢包混用多種幣別」的說明 */
  readonly hint?: string
}

export function SummaryCard({
  monthTitle,
  transactionCount,
  incomeMinor,
  expenseMinor,
  netMinor,
  currency,
  hint,
}: SummaryCardProps) {
  return (
    <View style={styles.card}>
      <Text style={styles.caption}>
        {monthTitle}・{transactionCount} 筆計入收支
      </Text>

      <SummaryRow label="收入" value={incomeMinor} currency={currency} tone="income" />
      <SummaryRow label="支出" value={expenseMinor} currency={currency} tone="expense" />

      <View style={styles.divider} />

      <View style={styles.netRow}>
        <Text style={styles.netLabel}>結餘</Text>
        <Text style={[styles.netValue, netMinor < 0 ? styles.negative : styles.positive]}>
          {formatMoney(netMinor, currency)}
        </Text>
      </View>

      {hint === undefined ? null : <Text style={styles.caption}>{hint}</Text>}
    </View>
  )
}

interface SummaryRowProps {
  readonly label: string
  readonly value: Minor
  readonly currency: string
  readonly tone: 'income' | 'expense'
}

function SummaryRow({ label, value, currency, tone }: SummaryRowProps) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, tone === 'income' ? styles.positive : styles.negative]}>
        {formatMoney(value, currency)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  caption: { ...text.caption },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  rowLabel: { ...text.body, flex: 1 },
  rowValue: { ...text.bodyLarge, fontWeight: '600' },
  divider: { height: 1, marginVertical: spacing.xs, backgroundColor: colors.border },
  netRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  netLabel: { ...text.body, flex: 1, fontWeight: '600' },
  netValue: { ...text.title },
  positive: { color: colors.success },
  negative: { color: colors.danger },
})
