import { StyleSheet, Switch, Text, View } from 'react-native'

import { colors } from '../../../../ui/tokens/colors'
import { radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'

/**
 * 開關列（給「旅行是否計入本月」用，§4.2.6）。
 *
 * 顏色一律取自 tokens；文字說明放在標題下方，讓使用者知道「預設是關」的意義。
 */

interface ToggleRowProps {
  readonly label: string
  readonly description: string
  readonly value: boolean
  readonly onValueChange: (value: boolean) => void
  readonly disabled?: boolean
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  disabled = false,
}: ToggleRowProps) {
  return (
    <View style={styles.row}>
      <View style={styles.textBlock}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <Switch
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled }}
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.surfaceMuted, true: colors.primarySoft }}
        thumbColor={value ? colors.primary : colors.textMuted}
        ios_backgroundColor={colors.surfaceMuted}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  textBlock: { flex: 1, gap: spacing.xs },
  label: { ...text.bodyLarge, fontWeight: '600' },
  description: { ...text.caption },
})
