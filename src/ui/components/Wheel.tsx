import { useEffect, useRef } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import type { ScrollViewInstance } from 'react-native'

import { colors } from '../tokens/colors'
import { text } from '../tokens/typography'

/**
 * 通用滾輪（2026-12-03 抽出）。
 *
 * 純 JS：ScrollView + snapToInterval，沒有原生模組、不會因版本不同而白屏。
 * 原本長在 DateTimeField 裡，現在日期／時間／年月選擇器共用同一份。
 */

export const WHEEL_ITEM_HEIGHT = 40
export const WHEEL_VISIBLE_ITEMS = 5

const WHEEL_HEIGHT = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ITEMS

export interface WheelItem {
  readonly label: string
  readonly value: number
}

interface WheelProps {
  readonly items: readonly WheelItem[]
  readonly selectedIndex: number
  readonly onSelect: (index: number) => void
  readonly accessibilityLabel: string
  /** 是否顯示中間的選取框線（年月選擇器用 false 也可以） */
  readonly showHighlight?: boolean
}

export function Wheel({
  items,
  selectedIndex,
  onSelect,
  accessibilityLabel,
  showHighlight = true,
}: WheelProps) {
  const scrollRef = useRef<ScrollViewInstance>(null)
  const lastEmitted = useRef(selectedIndex)

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: selectedIndex * WHEEL_ITEM_HEIGHT, animated: false })
    lastEmitted.current = selectedIndex
  }, [selectedIndex])

  function handleScrollEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const offsetY = event.nativeEvent.contentOffset.y
    const rawIndex = Math.round(offsetY / WHEEL_ITEM_HEIGHT)
    const index = Math.min(Math.max(rawIndex, 0), items.length - 1)
    if (index === lastEmitted.current) return
    lastEmitted.current = index
    onSelect(index)
  }

  return (
    <View style={styles.wheel} accessibilityLabel={accessibilityLabel} accessible={false}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ITEM_HEIGHT}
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
      {showHighlight ? <View pointerEvents="none" style={styles.wheelHighlight} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wheel: { flex: 1, height: WHEEL_HEIGHT, overflow: 'hidden' },
  wheelContent: {
    paddingVertical: WHEEL_ITEM_HEIGHT * Math.floor(WHEEL_VISIBLE_ITEMS / 2),
  },
  wheelItem: { height: WHEEL_ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  wheelText: { ...text.body, color: colors.textMuted },
  wheelTextActive: { ...text.bodyLarge, color: colors.text, fontWeight: '700' },
  wheelHighlight: {
    position: 'absolute',
    left: 4,
    right: 4,
    top: WHEEL_ITEM_HEIGHT * Math.floor(WHEEL_VISIBLE_ITEMS / 2),
    height: WHEEL_ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
})
