import { useEffect, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../tokens/colors'
import { radius, spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'
import { Wheel } from './Wheel'

/**
 * 年月選擇器（2026-12-03）。
 *
 * 行為刻意與日曆頁一致：點「2026 年 12 月」→ 彈出全寬視窗，
 * 兩條滾輪（年／月）＋取消／確定。
 *
 * 年份範圍會跟著目前選取的年份滑動，所以沒有「只到 2036」這種上限。
 */

const BASE_YEAR = new Date().getFullYear()

function buildYears(selectedYear: number): number[] {
  const start = Math.min(selectedYear - 5, BASE_YEAR - 5)
  const end = Math.max(selectedYear + 10, BASE_YEAR + 10)
  const years: number[] = []
  for (let year = start; year <= end; year += 1) years.push(year)
  return years
}

const MONTH_LABELS = [
  '1 月',
  '2 月',
  '3 月',
  '4 月',
  '5 月',
  '6 月',
  '7 月',
  '8 月',
  '9 月',
  '10 月',
  '11 月',
  '12 月',
] as const

interface MonthPickerProps {
  readonly visible: boolean
  /** 目前選取的年份 */
  readonly year: number
  /** 0 = 一月 */
  readonly monthIndex: number
  readonly onCancel: () => void
  readonly onConfirm: (year: number, monthIndex: number) => void
}

export function MonthPicker({
  visible,
  year,
  monthIndex,
  onCancel,
  onConfirm,
}: MonthPickerProps) {
  const [draftYear, setDraftYear] = useState(year)
  const [draftMonthIndex, setDraftMonthIndex] = useState(monthIndex)

  // 每次開啟都回到外部的目前值，避免上次沒確定的選擇留著。
  useEffect(() => {
    if (visible) {
      setDraftYear(year)
      setDraftMonthIndex(monthIndex)
    }
  }, [visible, year, monthIndex])

  const years = buildYears(draftYear)
  const yearIndex = Math.max(0, years.indexOf(draftYear))

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="關閉年月選擇"
          onPress={onCancel}
        />
        <View style={styles.card}>
          <Text style={styles.title}>選擇年月</Text>

          <View style={styles.wheels}>
            <Wheel
              accessibilityLabel="年份"
              items={years.map((value) => ({ label: `${value} 年`, value }))}
              selectedIndex={yearIndex}
              onSelect={(index) => setDraftYear(years[index] ?? draftYear)}
            />
            <Wheel
              accessibilityLabel="月份"
              items={MONTH_LABELS.map((label, index) => ({ label, value: index }))}
              selectedIndex={draftMonthIndex}
              onSelect={(index) => setDraftMonthIndex(index)}
            />
          </View>

          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={onCancel} style={styles.actionButton}>
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => onConfirm(draftYear, draftMonthIndex)}
              style={styles.actionButton}
            >
              <Text style={styles.confirmText}>確定</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  card: {
    width: '100%',
    maxWidth: 380,
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  title: { ...text.title, textAlign: 'center' },
  wheels: { flexDirection: 'row' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md },
  actionButton: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  cancelText: { ...text.body, color: colors.textMuted },
  confirmText: { ...text.body, color: colors.primary, fontWeight: '600' },
})
