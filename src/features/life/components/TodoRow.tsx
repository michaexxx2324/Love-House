import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Todo } from '../../../data/repos/types'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { formatDoneLabel, formatDueLabel } from '../todoGrouping'

/**
 * 單一待辦列（PROJECT.md §4.3）。
 *
 * 互動只有兩個：
 * - 左邊的圓圈＝勾選完成（兩人都可以勾，Q26 共享編輯）；
 * - 點文字＝開啟編輯（改內容、到期日、指派、刪除）。
 *
 * 「指派」只是標記誰負責，不是可見性開關：兩位成員都看得到每一列（§4.3）。
 */

interface TodoRowProps {
  readonly todo: Todo
  readonly todayKey: string
  readonly viewerUserId: string | null
  readonly partnerUserId: string | null
  /** 顯示名稱（自訂名稱或「我／對方」），由 ui/hooks/usePeopleNames 提供。 */
  readonly viewerLabel: string
  readonly partnerLabel: string
  /** 寫入中：暫時停止這一列的互動，避免連點造成版本衝突。 */
  readonly disabled?: boolean
  readonly onToggle: (todo: Todo) => void
  readonly onPress: (todo: Todo) => void
}

function assigneeLabel(
  todo: Todo,
  viewerUserId: string | null,
  partnerUserId: string | null,
  viewerLabel: string,
  partnerLabel: string,
): string | null {
  if (todo.assigneeUserId === null) return null
  if (viewerUserId !== null && todo.assigneeUserId === viewerUserId) return viewerLabel
  if (partnerUserId !== null && todo.assigneeUserId === partnerUserId) return partnerLabel
  // 成員清單載入失敗時，只知道「不是自己」；不猜成某個名字。
  return partnerLabel
}

export function TodoRow({
  todo,
  todayKey,
  viewerUserId,
  partnerUserId,
  viewerLabel,
  partnerLabel,
  disabled = false,
  onToggle,
  onPress,
}: TodoRowProps) {
  const done = todo.doneAt !== null
  const dueLabel = done ? null : formatDueLabel(todo.dueOn, todayKey)
  const doneLabel = done ? formatDoneLabel(todo.doneAt) : null
  const assignee = assigneeLabel(todo, viewerUserId, partnerUserId, viewerLabel, partnerLabel)
  const overdue = dueLabel !== null && dueLabel.startsWith('逾期')

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`${todo.title}，${done ? '已完成' : '未完成'}`}
        accessibilityState={{ checked: done, disabled }}
        disabled={disabled}
        hitSlop={hitSlop}
        onPress={() => onToggle(todo)}
        style={[styles.checkbox, done ? styles.checkboxDone : null]}
        testID={`todo-toggle-${todo.id}`}
      >
        {done ? <Text style={styles.checkmark}>✓</Text> : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`編輯待辦：${todo.title}`}
        disabled={disabled}
        onPress={() => onPress(todo)}
        style={styles.main}
        testID={`todo-row-${todo.id}`}
      >
        <Text style={[styles.title, done ? styles.titleDone : null]} numberOfLines={2}>
          {todo.title}
        </Text>

        {dueLabel === null && doneLabel === null && assignee === null && todo.notes === null ? null : (
          <View style={styles.metaRow}>
            {doneLabel === null ? null : (
              <Text style={styles.metaText}>{doneLabel}完成</Text>
            )}
            {dueLabel === null ? null : (
              <Text style={[styles.metaText, overdue ? styles.metaOverdue : null]}>
                {dueLabel}
              </Text>
            )}
            {assignee === null ? null : (
              <View style={styles.assigneeChip}>
                <Text style={styles.assigneeText}>{assignee}</Text>
              </View>
            )}
            {todo.notes === null ? null : (
              <Text style={styles.notes} numberOfLines={1}>
                {todo.notes}
              </Text>
            )}
          </View>
        )}
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  checkbox: {
    width: 26,
    height: 26,
    marginTop: 1,
    borderRadius: radius.full,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { borderColor: colors.success, backgroundColor: colors.success },
  checkmark: { ...text.body, color: colors.textInverse, fontWeight: '700', lineHeight: 18 },
  main: { flex: 1, gap: spacing.xs },
  title: { ...text.bodyLarge },
  titleDone: { color: colors.textMuted, textDecorationLine: 'line-through' },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  metaText: { ...text.caption },
  metaOverdue: { color: colors.danger, fontWeight: '600' },
  assigneeChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  assigneeText: { ...text.caption, color: colors.primary, fontWeight: '600' },
  notes: { ...text.caption, flexShrink: 1 },
})
