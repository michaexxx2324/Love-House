import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native'
import type { ViewStyle } from 'react-native'

import { colors } from '../tokens/colors'
import { radius, spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

interface ButtonProps {
  readonly label: string
  readonly onPress: () => void
  readonly variant?: Variant
  readonly disabled?: boolean
  readonly loading?: boolean
  readonly style?: ViewStyle
  readonly testID?: string
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  style,
  testID,
}: ButtonProps) {
  const isDisabled = disabled || loading

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        pressed && !isDisabled ? styles.pressed : null,
        isDisabled ? styles.disabled : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.textInverse : colors.text} />
      ) : (
        <Text style={[styles.label, styles[`${variant}Label`]]}>{label}</Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.surfaceMuted },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.45 },
  label: { fontSize: 16, fontWeight: '600' },
  primaryLabel: { color: colors.textInverse },
  secondaryLabel: { color: colors.text },
  ghostLabel: { color: colors.primary },
  dangerLabel: { color: colors.danger },
})
