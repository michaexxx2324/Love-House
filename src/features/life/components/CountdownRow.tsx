import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Countdown } from '../../../data/repos/types'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import {
  formatCountdownSummary,
  formatCountdownTarget,
  formatOccurrenceYear,
} from '../countdownMath'
import type { CountdownTiming } from '../countdownMath'

/**
 * 單一倒數列（PROJECT.md §4.3 M4.2）。
 *
 * 左邊：名稱＋目標日（每年重複會寫「每年 X月X日」）；右邊：就是今天／還有 N 天／已過 N 天。
 * 點整列＝開啟編輯（改日期、開關每年重複、刪除）。
 */

interface CountdownRowProps {
  readonly countdown: Countdown
  readonly timing: CountdownTiming
  readonly todayKey: string
  readonly disabled?: boolean
  readonly onPress: (countdown: Countdown) => void
}

export function CountdownRow({
  countdown,
  timing,
  todayKey,
  disabled = false,
  onPress,
}: CountdownRowProps) {
  const summary = formatCountdownSummary(timing)
  const target = formatCountdownTarget(countdown, todayKey)
  const occurrenceYear = formatOccurrenceYear(countdown, timing)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${countdown.title}，${summary}`}
      disabled={disabled}
      onPress={() => onPress(countdown)}
      style={styles.row}
      testID={`countdown-row-${countdown.id}`}
    >
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={2}>
          {countdown.title}
        </Text>
        <Text style={styles.meta}>
          {target}
          {occurrenceYear === null ? '' : ` · ${occurrenceYear}`}
        </Text>
        {countdown.notes === null ? null : (
          <Text style={styles.notes} numberOfLines={1}>
            {countdown.notes}
          </Text>
        )}
      </View>

      <View style={styles.valueBlock}>
        <Text
          style={[
            styles.summary,
            timing.kind === 'today' ? styles.summaryToday : null,
            timing.kind === 'elapsed' ? styles.summaryElapsed : null,
          ]}
        >
          {summary}
        </Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  main: { flex: 1, gap: spacing.xs },
  title: { ...text.bodyLarge },
  meta: { ...text.caption },
  notes: { ...text.caption },
  valueBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
    minWidth: 88,
  },
  summary: { ...text.caption, color: colors.primary, fontWeight: '700' },
  summaryToday: { color: colors.primary },
  summaryElapsed: { color: colors.textMuted },
})
