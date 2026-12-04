import { StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import {
  formatCycleSource,
  formatDaysUntil,
  formatFertileWindow,
  formatMonthDay,
} from '../periodMath'
import type { PeriodSummary } from '../periodMath'

/**
 * 經期摘要卡（PROJECT.md §4.3 M4.3）。
 *
 * 顯示：目前週期第 N 天、上次開始日、週期長度、預計下次（日期＋天數）、易孕期估算。
 * **免責文字固定顯示**：簡單估算，不是醫療建議，不能當避孕或健康判斷依據。
 */

interface PeriodSummaryCardProps {
  readonly summary: PeriodSummary
}

export function PeriodSummaryCard({ summary }: PeriodSummaryCardProps) {
  const late = summary.daysUntilNext < 0

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.topBlock}>
          <Text style={styles.label}>目前週期</Text>
          <Text style={styles.bigValue}>第 {summary.cycleDay} 天</Text>
        </View>
        <View style={[styles.topBlock, styles.topBlockRight]}>
          <Text style={styles.label}>預計下次</Text>
          <Text style={styles.bigValue}>{formatMonthDay(summary.nextStartOn)}</Text>
          <Text style={[styles.daysUntil, late ? styles.daysUntilLate : null]}>
            {formatDaysUntil(summary.daysUntilNext)}
          </Text>
        </View>
      </View>

      <View style={styles.infoRow}>
        <Text style={styles.label}>上次開始</Text>
        <Text style={styles.value}>{formatMonthDay(summary.lastStartOn)}</Text>
      </View>
      <View style={styles.infoRow}>
        <Text style={styles.label}>週期長度</Text>
        <Text style={styles.value}>{summary.cycleLengthDays} 天</Text>
      </View>
      <View style={styles.infoRow}>
        <Text style={styles.label}>易孕期</Text>
        <Text style={styles.value}>{formatFertileWindow(summary)}</Text>
      </View>

      <Text style={styles.source}>{formatCycleSource(summary)}</Text>

      <View style={styles.disclaimer}>
        <Text style={styles.disclaimerText}>
          以上只是簡單估算，不是醫療建議，不能當作避孕或健康判斷的依據。
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  topBlock: { flex: 1, gap: spacing.xs },
  topBlockRight: { alignItems: 'flex-end' },
  label: { ...text.caption },
  bigValue: { ...text.title },
  daysUntil: { ...text.caption, color: colors.primary, fontWeight: '700' },
  daysUntilLate: { color: colors.danger },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  value: { ...text.body },
  source: { ...text.caption },
  disclaimer: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  disclaimerText: { ...text.caption },
})
