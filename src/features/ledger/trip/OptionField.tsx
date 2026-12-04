import { useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 下拉選單欄位（幣別／分類／錢包共用）。
 *
 * 不用原生 Picker：專案不新增依賴，而且 Android 的原生 Picker 是對話框、
 * 行為與 iOS 不一致。這裡用 Modal + 清單，兩平台一致、可捲動、可顯示提示文字。
 */

export interface OptionItem {
  readonly label: string
  readonly value: string
  readonly hint?: string
}

interface OptionFieldProps {
  readonly label: string
  readonly value: string
  readonly options: readonly OptionItem[]
  readonly onChange: (value: string) => void
  readonly placeholder?: string
  readonly title?: string
  readonly error?: string | null
  readonly hint?: string
  readonly disabled?: boolean
  readonly testID?: string
}

export function OptionField({
  label,
  value,
  options,
  onChange,
  placeholder = '請選擇',
  title,
  error,
  hint,
  disabled = false,
  testID,
}: OptionFieldProps) {
  const [open, setOpen] = useState(false)
  const selected = options.find((option) => option.value === value)

  function handleSelect(next: string) {
    onChange(next)
    setOpen(false)
  }

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}：${selected?.label ?? placeholder}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        testID={testID}
        style={[styles.field, error ? styles.fieldError : null, disabled ? styles.disabled : null]}
      >
        <Text style={[styles.value, selected === undefined ? styles.placeholder : null]}>
          {selected?.label ?? placeholder}
        </Text>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {error === null || error === undefined ? (
        hint !== undefined ? <Text style={styles.hint}>{hint}</Text> : null
      ) : null}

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
            accessibilityLabel="關閉選單"
            onPress={() => setOpen(false)}
          />
          <View style={styles.card}>
            <Text style={styles.modalTitle}>{title ?? label}</Text>

            {options.length === 0 ? (
              <Text style={styles.empty}>目前沒有可選項目。</Text>
            ) : (
              <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
                {options.map((option) => {
                  const active = option.value === value
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => handleSelect(option.value)}
                      style={[styles.option, active ? styles.optionActive : null]}
                    >
                      <View style={styles.optionTextBlock}>
                        <Text style={[styles.optionLabel, active ? styles.optionLabelActive : null]}>
                          {option.label}
                        </Text>
                        {option.hint !== undefined ? (
                          <Text style={styles.optionHint}>{option.hint}</Text>
                        ) : null}
                      </View>
                      {active ? <Text style={styles.check}>✓</Text> : null}
                    </Pressable>
                  )
                })}
              </ScrollView>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={() => setOpen(false)}
              style={styles.cancel}
            >
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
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
  disabled: { opacity: 0.5 },
  value: { ...text.body, flex: 1 },
  placeholder: { color: colors.textMuted },
  chevron: { ...text.caption, color: colors.textMuted },
  error: { ...text.caption, color: colors.danger },
  hint: { ...text.caption },
  modalRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '80%',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  modalTitle: { ...text.title, textAlign: 'center' },
  list: { flexGrow: 0, flexShrink: 1 },
  option: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  optionActive: { backgroundColor: colors.primarySoft },
  optionTextBlock: { flex: 1, gap: spacing.xs },
  optionLabel: { ...text.body },
  optionLabelActive: { color: colors.primary, fontWeight: '600' },
  optionHint: { ...text.caption },
  check: { ...text.bodyLarge, color: colors.primary, fontWeight: '700' },
  empty: { ...text.caption, textAlign: 'center', paddingVertical: spacing.lg },
  cancel: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelText: { ...text.body, color: colors.primary, fontWeight: '600' },
})
