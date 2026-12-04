import { Pressable, StyleSheet, Text } from 'react-native'

import type { PeriodLog } from '../../../data/repos/types'
import { colors } from '../../../ui/tokens/colors'
import { spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatMonthDay } from '../periodMath'

/** 一筆經期記錄（PROJECT.md §4.3 M4.3）：日期＋備註；點擊編輯／刪除。 */

interface PeriodLogRowProps {
  readonly log: PeriodLog
  readonly disabled?: boolean
  readonly onPress: (log: PeriodLog) => void
}

export function PeriodLogRow({ log, disabled = false, onPress }: PeriodLogRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`經期記錄：${formatMonthDay(log.startedOn)}${log.note === null ? '' : `，${log.note}`}`}
      disabled={disabled}
      onPress={() => onPress(log)}
      style={styles.row}
      testID={`period-row-${log.id}`}
    >
      <Text style={styles.date}>{formatMonthDay(log.startedOn)}</Text>
      <Text style={styles.note} numberOfLines={1}>
        {log.note ?? '—'}
      </Text>
      <Text style={styles.chevron}>›</Text>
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
    minHeight: 44,
  },
  date: { ...text.body, fontWeight: '600', minWidth: 72 },
  note: { ...text.caption, flex: 1 },
  chevron: { ...text.body, color: colors.textMuted },
})
