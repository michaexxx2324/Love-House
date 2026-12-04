import { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import type { ScrollViewInstance } from 'react-native'

import { colors } from '../tokens/colors'
import { radius, spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'

/**
 * 日期／時間滾輪選擇欄（2026-12-03）。
 *
 * 為什麼自己寫滾輪而不是用套件：
 * - `@react-native-community/datetimepicker` 在 Android 是日曆對話框，不是滾輪。
 * - `@react-native-picker/picker` 在 Android 是**下拉選單**，也不是滾輪。
 * - 兩者都是原生模組，載入失敗就白屏（已在 gesture-handler 上吃過虧）。
 *
 * 這裡用 ScrollView + snapToInterval 自製滾輪：純 JS、零原生依賴、兩個平台行為一致。
 */

const ITEM_HEIGHT = 40
const VISIBLE_ITEMS = 5
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS

// ---------------------------------------------------------------------------
// 日期轉換
// ---------------------------------------------------------------------------

function splitDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split('-').map(Number)
  return {
    year: Number.isFinite(year) ? year : new Date().getFullYear(),
    month: Number.isFinite(month) ? month : 1,
    day: Number.isFinite(day) ? day : 1,
  }
}

function buildDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 顯示用格式：2026年12月25日（週五）。刻意不依賴 features 層，維持 ui 的可重用性。 */
export function formatDateKeyLabel(dateKey: string): string {
  const parts = dateKey.split('-').map(Number)
  const year = parts[0]
  const month = parts[1]
  const day = parts[2]
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateKey
  }
  const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六']
  const weekday = weekdayLabels[new Date(year, month - 1, day, 12).getDay()] ?? ''
  return `${year}年${month}月${day}日（週${weekday}）`
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function todayDateKey(): string {
  const now = new Date()
  return buildDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

function timeToParts(time: string | null): { hour: number; minute: number } {
  if (time !== null && /^\d{2}:\d{2}$/.test(time)) {
    const [hour, minute] = time.split(':').map(Number)
    return { hour: hour ?? 9, minute: minute ?? 0 }
  }
  return { hour: 9, minute: 0 }
}

function buildTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// 滾輪（純 JS）
// ---------------------------------------------------------------------------

interface WheelProps {
  readonly items: readonly { readonly label: string; readonly value: number }[]
  readonly selectedIndex: number
  readonly onSelect: (index: number) => void
  readonly accessibilityLabel: string
}

function Wheel({ items, selectedIndex, onSelect, accessibilityLabel }: WheelProps) {
  const scrollRef = useRef<ScrollViewInstance>(null)
  const lastEmitted = useRef(selectedIndex)

  // 外部改變選取（例如換了月份導致天數變少）時，把滾輪對齊。
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: selectedIndex * ITEM_HEIGHT, animated: false })
    lastEmitted.current = selectedIndex
  }, [selectedIndex])

  function handleScrollEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const offsetY = event.nativeEvent.contentOffset.y
    const rawIndex = Math.round(offsetY / ITEM_HEIGHT)
    const index = Math.min(Math.max(rawIndex, 0), items.length - 1)
    if (index === lastEmitted.current) return
    lastEmitted.current = index
    onSelect(index)
  }

  return (
    <View
      style={styles.wheel}
      accessibilityLabel={accessibilityLabel}
      accessible={false}
    >
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        nestedScrollEnabled
        contentContainerStyle={styles.wheelContent}
        onMomentumScrollEnd={handleScrollEnd}
        onScrollEndDrag={handleScrollEnd}
        scrollEventThrottle={16}
      >
        {items.map((item, index) => (
          <View key={item.value} style={styles.wheelItem}>
            <Text style={[styles.wheelText, index === selectedIndex ? styles.wheelTextActive : null]}>
              {item.label}
            </Text>
          </View>
        ))}
      </ScrollView>
      <View pointerEvents="none" style={styles.wheelHighlight} />
    </View>
  )
}

// ---------------------------------------------------------------------------
// 欄位
// ---------------------------------------------------------------------------

interface DateTimeFieldProps {
  readonly label: string
  readonly mode: 'date' | 'time'
  /** date 模式是 YYYY-MM-DD，time 模式是 HH:MM */
  readonly value: string
  readonly onChange: (next: string) => void
  readonly onClear?: () => void
  readonly clearLabel?: string
  readonly error?: string | null
  readonly hint?: string
  readonly testID?: string
}

export function DateTimeField({
  label,
  mode,
  value,
  onChange,
  onClear,
  clearLabel = '清除',
  error,
  hint,
  testID,
}: DateTimeFieldProps) {
  const [open, setOpen] = useState(false)

  const hasValue = value.trim().length > 0
  const displayValue =
    mode === 'date' ? (hasValue ? formatDateKeyLabel(value) : '選擇日期') : hasValue ? value : '全日'

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}：${displayValue}`}
        onPress={() => setOpen((current) => !current)}
        testID={testID}
        style={[styles.field, error ? styles.fieldError : null]}
      >
        <Text style={[styles.value, hasValue ? null : styles.placeholder]}>{displayValue}</Text>
        <Text style={styles.chevron}>{open ? '▴' : '▾'}</Text>
      </Pressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!error && hint ? <Text style={styles.hint}>{hint}</Text> : null}

      {onClear !== undefined && hasValue ? (
        <Pressable accessibilityRole="button" onPress={onClear} style={styles.clearButton}>
          <Text style={styles.clearText}>{clearLabel}</Text>
        </Pressable>
      ) : null}

      {/*
        滾輪放在彈出視窗裡（2026-12-03 修正）：
        原本是「在欄位下方展開」，但欄位只有半個螢幕寬，
        三欄日期會被擠爛，兩個欄位同時打開還會互相重疊（實機截圖確認）。
        改成全寬 modal，一次只會有一個滾輪。
      */}
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="關閉選擇器"
            onPress={() => setOpen(false)}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{label}</Text>
            <View style={styles.wheelBox}>
              {mode === 'date' ? (
                <DateWheels value={value} onChange={onChange} />
              ) : (
                <TimeWheels value={value} onChange={onChange} />
              )}
            </View>
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setOpen(false)}
                style={styles.modalCancel}
              >
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setOpen(false)}
                style={styles.modalDone}
              >
                <Text style={styles.doneText}>完成</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const YEAR_OPTIONS = Array.from({ length: 111 }, (_, index) => 1990 + index)
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1)
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, index) => index)
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, index) => index)

interface WheelsProps {
  readonly value: string
  readonly onChange: (next: string) => void
}

function DateWheels({ value, onChange }: WheelsProps) {
  const base = splitDateKey(value.trim().length > 0 ? value : todayDateKey())
  const maxDay = daysInMonth(base.year, base.month)
  const day = Math.min(base.day, maxDay)

  function emit(year: number, month: number, nextDay: number) {
    onChange(buildDateKey(year, month, Math.min(nextDay, daysInMonth(year, month))))
  }

  return (
    <View style={styles.wheelRow}>
      <Wheel
        accessibilityLabel="年份"
        items={YEAR_OPTIONS.map((year) => ({ label: `${year} 年`, value: year }))}
        selectedIndex={Math.max(0, YEAR_OPTIONS.indexOf(base.year))}
        onSelect={(index) => {
          const year = YEAR_OPTIONS[index] ?? base.year
          emit(year, base.month, Math.min(day, daysInMonth(year, base.month)))
        }}
      />
      <Wheel
        accessibilityLabel="月份"
        items={MONTH_OPTIONS.map((month) => ({ label: `${month} 月`, value: month }))}
        selectedIndex={base.month - 1}
        onSelect={(index) => {
          const month = MONTH_OPTIONS[index] ?? base.month
          emit(base.year, month, Math.min(day, daysInMonth(base.year, month)))
        }}
      />
      <Wheel
        accessibilityLabel="日期"
        items={Array.from({ length: maxDay }, (_, index) => ({
          label: `${index + 1} 日`,
          value: index + 1,
        }))}
        selectedIndex={day - 1}
        onSelect={(index) => emit(base.year, base.month, index + 1)}
      />
    </View>
  )
}

function TimeWheels({ value, onChange }: WheelsProps) {
  const { hour, minute } = timeToParts(value.trim().length > 0 ? value : null)

  return (
    <View style={styles.wheelRow}>
      <Wheel
        accessibilityLabel="小時"
        items={HOUR_OPTIONS.map((option) => ({
          label: `${String(option).padStart(2, '0')} 時`,
          value: option,
        }))}
        selectedIndex={hour}
        onSelect={(index) => onChange(buildTime(index, minute))}
      />
      <Wheel
        accessibilityLabel="分鐘"
        items={MINUTE_OPTIONS.map((option) => ({
          label: `${String(option).padStart(2, '0')} 分`,
          value: option,
        }))}
        selectedIndex={minute}
        onSelect={(index) => onChange(buildTime(hour, index))}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xs },
  label: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  field: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  fieldError: { borderColor: colors.danger },
  value: { ...text.body, flex: 1 },
  placeholder: { color: colors.textMuted },
  chevron: { ...text.caption, color: colors.textMuted },
  hint: { ...text.caption },
  error: { ...text.caption, color: colors.danger },
  clearButton: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  clearText: { ...text.caption, color: colors.primary, fontWeight: '600' },
  wheelBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingVertical: spacing.sm,
  },
  wheelRow: { flexDirection: 'row' },
  wheel: { flex: 1, height: WHEEL_HEIGHT, overflow: 'hidden' },
  wheelContent: { paddingVertical: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2) },
  wheelItem: { height: ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  wheelText: { ...text.body, color: colors.textMuted },
  wheelTextActive: { ...text.bodyLarge, color: colors.text, fontWeight: '700' },
  wheelHighlight: {
    position: 'absolute',
    left: spacing.xs,
    right: spacing.xs,
    top: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2),
    height: ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  doneButton: { alignSelf: 'flex-end', paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  doneText: { ...text.body, color: colors.primary, fontWeight: '600' },
  modalRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  modalTitle: { ...text.title, textAlign: 'center' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.lg },
  modalCancel: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  modalDone: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  cancelText: { ...text.body, color: colors.textMuted },
})
