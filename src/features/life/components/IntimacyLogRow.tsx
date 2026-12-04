import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { IntimacyLog } from '../../../data/repos/types'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatMonthDay } from '../periodMath'

/** 一筆親密記錄（PROJECT.md §4.3 M4.3）：日期＋心情＋備註；點擊編輯／刪除。 */

interface IntimacyLogRowProps {
  readonly log: IntimacyLog
  readonly disabled?: boolean
  readonly onPress: (log: IntimacyLog) => void
}

export function IntimacyLogRow({ log, disabled = false, onPress }: IntimacyLogRowProps) {
  const mood = log.mood

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`親密記錄：${formatMonthDay(log.occurredOn)}${mood === null ? '' : `，${mood}`}`}
      disabled={disabled}
      onPress={() => onPress(log)}
      style={styles.row}
      testID={`intimacy-row-${log.id}`}
    >
      <View style={styles.main}>
        <View style={styles.titleRow}>
          <Text style={styles.date}>{formatMonthDay(log.occurredOn)}</Text>
          {mood === null ? null : (
            <View style={styles.moodChip}>
              <Text style={styles.moodText}>{mood}</Text>
            </View>
          )}
        </View>
        {log.note === null ? null : (
          <Text style={styles.note} numberOfLines={1}>
            {log.note}
          </Text>
        )}
      </View>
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
  main: { flex: 1, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  date: { ...text.body, fontWeight: '600' },
  moodChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  moodText: { ...text.caption, color: colors.primary, fontWeight: '600' },
  note: { ...text.caption },
  chevron: { ...text.body, color: colors.textMuted },
})
