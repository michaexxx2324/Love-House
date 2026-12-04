import { StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../../ui/tokens/colors'
import { radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import { formatProgressPercent } from '../format'

/**
 * 存錢目標的進度條（PROJECT.md §4.2.2「存錢目標：目標金額、期限、進度」）。
 *
 * 比例 0–1；超出目標就停在 100%（顯示「已達成」由呼叫方決定），
 * 不讓進度條畫出容器之外。
 */

interface ProgressBarProps {
  readonly ratio: number
  readonly accessibilityLabel: string
}

export function ProgressBar({ ratio, accessibilityLabel }: ProgressBarProps) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0))

  return (
    <View
      style={styles.track}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
    >
      <View style={[styles.fill, { width: `${clamped * 100}%` }]} />
    </View>
  )
}

/** 進度條＋百分比，目標卡共用。 */
export function GoalProgress({ goalLabel, ratio }: { goalLabel: string; ratio: number }) {
  return (
    <View style={styles.row}>
      <View style={styles.barWrapper}>
        <ProgressBar ratio={ratio} accessibilityLabel={`${goalLabel} 進度`} />
      </View>
      <Text style={styles.percent}>{formatProgressPercent(ratio)}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    height: 8,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  barWrapper: { flex: 1 },
  percent: { ...text.caption, fontWeight: '700' },
})
