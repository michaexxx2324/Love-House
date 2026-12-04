import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatPhotoCount, formatPhotoCountLabel } from '../attachments/format'
import { formatOccurrenceTime, notesSummary } from '../format'
import type { CalendarOccurrence } from '../types'

/**
 * 當日事件列表的一列（PROJECT.md §4.1「備註」「共用日曆」、§6.12 附件）。
 *
 * 顯示時間、標題、備註摘要、重複標記與相片數量（例：📷 2）；
 * 點一下進入編輯。相片本身不在這裡載入——縮圖只在打開表單後才要網址，
 * 月視圖只拿「有幾張」的中介資料（見 attachments/useEventAttachments.ts）。
 */

interface EventRowProps {
  readonly occurrence: CalendarOccurrence
  /** 該事件的相片數量（中介資料，不會觸發圖片下載） */
  readonly attachmentCount: number
  readonly onPress: (occurrence: CalendarOccurrence) => void
}

export function EventRow({ occurrence, attachmentCount, onPress }: EventRowProps) {
  const { event } = occurrence
  const summary = notesSummary(event.notes)
  const hasPhotos = attachmentCount > 0
  const photoLabel = formatPhotoCountLabel(attachmentCount)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        hasPhotos ? `編輯行程：${event.title}，${photoLabel}` : `編輯行程：${event.title}`
      }
      onPress={() => onPress(occurrence)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.timeColumn}>
        <Text style={styles.time}>{formatOccurrenceTime(occurrence)}</Text>
      </View>

      <View style={styles.content}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            {event.title}
          </Text>
          {event.recurrence !== null ? <Text style={styles.badge}>重複</Text> : null}
          {hasPhotos ? (
            <Text style={styles.photoBadge} accessibilityLabel={photoLabel}>
              {formatPhotoCount(attachmentCount)}
            </Text>
          ) : null}
        </View>
        {summary !== null ? (
          <Text style={styles.notes} numberOfLines={2}>
            {summary}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  timeColumn: { width: 72 },
  time: { ...text.caption, color: colors.primary, fontWeight: '700' },
  content: { flex: 1, gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...text.bodyLarge, flexShrink: 1 },
  badge: {
    ...text.caption,
    color: colors.primary,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '600',
  },
  photoBadge: {
    ...text.caption,
    color: colors.textMuted,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '600',
  },
  notes: { ...text.caption },
})
