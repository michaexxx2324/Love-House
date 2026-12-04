import { useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import type { DayNetTone } from '../ledgerFormat'
import { dayOfMonth } from '../monthGrid'

/**
 * 月曆的一格（PROJECT.md §4.1「建立事件」「共用日曆」、M3.1 每日淨額）。
 *
 * 只負責顯示：日期數字、今天外框、選取底色、事件小圓點、當日淨額。
 * 日期格式與事件數量字串由呼叫端先組好（見 ../format.ts），
 * 淨額字串也由呼叫端用 ../ledgerFormat.ts 的 dayNetLabel 組好，不在 JSX 拼字串。
 *
 * 互動（2026-12-03 使用者要求）：
 * - 點一下：選取該日，顯示當日行程
 * - 點兩下：直接在該日新增行程（React Native 沒有原生 double click，這裡自行計時）
 * - 長按：同樣新增（雙擊是隱藏手勢，長按是給不知道的人的後路）
 */

/** 一格最多顯示幾個圓點，超過由當日列表呈現。 */
const MAX_DOTS = 3

/** 兩次點擊間隔小於這個值就算雙擊。太長會誤觸，太短會點不到（手指操作實務值）。 */
const DOUBLE_TAP_MS = 320

interface CalendarCellProps {
  readonly dateKey: string
  readonly inCurrentMonth: boolean
  readonly isToday: boolean
  readonly isSelected: boolean
  readonly occurrenceCount: number
  /** 當日淨額字串（例：「−320.00」）；null 表示淨額 0 或沒有交易，不顯示 */
  readonly netLabel?: string | null
  /** 淨額方向（決定顏色）：支出 danger、收入 success */
  readonly netTone?: DayNetTone | null
  readonly accessibilityLabel: string
  readonly onPress: (dateKey: string) => void
  /** 點兩下時呼叫（新增行程） */
  readonly onDoubleTap?: (dateKey: string) => void
  /** 長按時呼叫（同樣新增，作為雙擊的替代入口） */
  readonly onLongPress?: (dateKey: string) => void
}

export function CalendarCell({
  dateKey,
  inCurrentMonth,
  isToday,
  isSelected,
  occurrenceCount,
  netLabel,
  netTone,
  accessibilityLabel,
  onPress,
  onDoubleTap,
  onLongPress,
}: CalendarCellProps) {
  const dots = Math.min(occurrenceCount, MAX_DOTS)
  const lastPressAtRef = useRef(0)

  function handlePress() {
    const now = Date.now()
    const isDoubleTap = onDoubleTap !== undefined && now - lastPressAtRef.current < DOUBLE_TAP_MS

    // 雙擊後歸零，避免第三次點擊被當成又一次雙擊。
    lastPressAtRef.current = isDoubleTap ? 0 : now

    onPress(dateKey)
    if (isDoubleTap) onDoubleTap(dateKey)
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="點兩下或長按可新增行程"
      accessibilityState={{ selected: isSelected }}
      onPress={handlePress}
      onLongPress={onLongPress ? () => onLongPress(dateKey) : undefined}
      delayLongPress={450}
      style={styles.pressable}
    >
      <View
        style={[
          styles.cell,
          isToday && !isSelected ? styles.todayCell : null,
          isSelected ? styles.selectedCell : null,
        ]}
      >
        <Text
          style={[
            styles.day,
            !inCurrentMonth ? styles.outsideDay : null,
            isSelected ? styles.selectedDay : null,
          ]}
        >
          {dayOfMonth(dateKey)}
        </Text>
        <View style={styles.dotRow}>
          {Array.from({ length: dots }, (_, index) => (
            <View key={index} style={[styles.dot, isSelected ? styles.selectedDot : null]} />
          ))}
        </View>
        {netLabel === null || netLabel === undefined ? null : (
          <Text
            style={[
              styles.net,
              netTone === 'income' ? styles.netIncome : styles.netExpense,
              // 選取格底色是 primary，紅／綠字會看不清；改用反白。
              isSelected ? styles.selectedNet : null,
            ]}
            numberOfLines={1}
            // 格子只有 40–50pt，放大字級會把金額擠掉；淨額是輔助資訊，不隨系統字級放大。
            allowFontScaling={false}
          >
            {netLabel}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  pressable: { flex: 1, padding: spacing.xs / 2 },
  cell: {
    flex: 1,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    gap: spacing.xs / 2,
    overflow: 'hidden',
  },
  todayCell: { borderWidth: 1, borderColor: colors.primary },
  selectedCell: { backgroundColor: colors.primary },
  day: { ...text.body, fontWeight: '600' },
  outsideDay: { color: colors.textMuted },
  selectedDay: { color: colors.textInverse },
  dotRow: { flexDirection: 'row', gap: spacing.xs / 2, height: 4 },
  dot: { width: 4, height: 4, borderRadius: radius.full, backgroundColor: colors.primary },
  selectedDot: { backgroundColor: colors.textInverse },
  net: { fontSize: 9, lineHeight: 11, fontWeight: '700' },
  netIncome: { color: colors.success },
  netExpense: { color: colors.danger },
  selectedNet: { color: colors.textInverse },
})
