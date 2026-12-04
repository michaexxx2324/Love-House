import { StyleSheet, Text, TextInput, View } from 'react-native'
import type { TextInputProps } from 'react-native'

import { colors } from '../tokens/colors'
import { radius, spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'

interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  readonly label: string
  readonly error?: string | null
  readonly hint?: string
}

export function TextField({ label, error, hint, ...inputProps }: TextFieldProps) {
  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...inputProps}
        style={[styles.input, error ? styles.inputError : null]}
        placeholderTextColor={colors.textMuted}
        autoCorrect={false}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!error && hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xs },
  label: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 16,
  },
  inputError: { borderColor: colors.danger },
  error: { ...text.caption, color: colors.danger },
  hint: { ...text.caption },
})
