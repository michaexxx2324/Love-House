import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 旅行表單用的單選晶片（PROJECT.md §4.2.4 匯率模式、§4.2.5 分攤開關）。
 *
 * 專案不引入第三方選擇器；顏色一律取自 tokens。
 * 這個檔案在 features/ledger/trip 內，避免跨 feature import（§8 架構紀律 1）。
 */

export interface TripChipOption<Value extends string> {
  readonly label: string
  readonly value: Value
}

interface ChoiceChipsProps<Value extends string> {
  readonly options: readonly TripChipOption<Value>[]
  readonly value: Value
  readonly onChange: (value: Value) => void
  readonly disabled?: boolean
  readonly accessibilityLabel?: string
}

export function ChoiceChips<Value extends string>({
  options,
  value,
  onChange,
  disabled = false,
  accessibilityLabel,
}: ChoiceChipsProps<Value>) {
  return (
    <View style={styles.row} accessibilityLabel={accessibilityLabel}>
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
