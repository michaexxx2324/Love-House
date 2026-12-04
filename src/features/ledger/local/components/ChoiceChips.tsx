import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../../ui/tokens/colors'
import { radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import type { SelectOption } from '../types'

/**
 * 單選晶片（交易類型、錢包類型、分攤方式共用）。
 *
 * 樣式與 features/calendar 的 ChoiceChips 一致，但**不在 features 之間互相 import**
 * （PROJECT.md §8 架構紀律 1），所以這裡是獨立的一份。
 */

interface ChoiceChipsProps<T extends string> {
  readonly options: readonly SelectOption<T>[]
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

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 40,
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
