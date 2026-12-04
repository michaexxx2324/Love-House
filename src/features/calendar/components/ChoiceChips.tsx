import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import type { ChoiceOption } from '../options'

/**
 * 表單用的選擇晶片（PROJECT.md §4.1「一鍵重複」、§8）。
 *
 * 不引入第三方元件；單選與多選共用同一套樣式，
 * 顏色一律取自 tokens，不在這裡寫死色值。
 */

interface ChoiceChipsProps<T extends string> {
  readonly options: readonly ChoiceOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  readonly disabled?: boolean
}

export function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
}: ChoiceChipsProps<T>) {
  return (
    <View style={styles.row}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={[styles.chip, selected ? styles.chipSelected : null]}
          >
            <Text style={[styles.chipLabel, selected ? styles.chipLabelSelected : null]}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

interface MultiChoiceChipsProps<T extends number | string> {
  readonly options: readonly ChoiceOption<T>[]
  readonly values: readonly T[]
  readonly onToggle: (value: T) => void
  readonly disabled?: boolean
}

export function MultiChoiceChips<T extends number | string>({
  options,
  values,
  onToggle,
  disabled = false,
}: MultiChoiceChipsProps<T>) {
  const selectedValues = new Set<T>(values)

  return (
    <View style={styles.row}>
      {options.map((option) => {
        const selected = selectedValues.has(option.value)
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onToggle(option.value)}
            style={[styles.chip, selected ? styles.chipSelected : null]}
          >
            <Text style={[styles.chipLabel, selected ? styles.chipLabelSelected : null]}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipLabel: { ...text.body, color: colors.text },
  chipLabelSelected: { color: colors.primary, fontWeight: '600' },
})
