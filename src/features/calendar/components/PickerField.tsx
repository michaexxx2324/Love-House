import { useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 下拉選單欄位（日曆快速記帳的錢包／分類）。
 *
 * 專案不新增第三方依賴，RN 內建也沒有可靠的下拉元件（§6.13 用原生模組吃過白屏），
 * 所以與既有記帳表單相同的做法：Pressable 欄位 + Modal 清單。
 * 這裡刻意自己寫一份（不 import features/ledger，§8 features 不得互相 import）。
 */

export interface PickerOption<T extends string> {
  readonly label: string
  readonly value: T
}

interface PickerFieldProps<T extends string> {
  readonly label: string
  readonly value: T | null
  readonly options: readonly PickerOption<T>[]
  readonly onSelect: (value: T | null) => void
  readonly placeholder?: string
  /** 允許「不指定」（例：分類的未分類） */
  readonly allowClear?: boolean
  readonly clearLabel?: string
  readonly error?: string | null
  readonly hint?: string
  readonly disabled?: boolean
  readonly testID?: string
}

export function PickerField<T extends string>({
  label,
  value,
  options,
  onSelect,
  placeholder = '請選擇',
  allowClear = false,
  clearLabel = '不指定',
  error,
  hint,
  disabled = false,
  testID,
}: PickerFieldProps<T>) {
  const [open, setOpen] = useState(false)

  const selected = options.find((option) => option.value === value)
  const displayValue = selected?.label ?? (allowClear && value === null ? clearLabel : placeholder)

  function choose(next: T | null) {
    setOpen(false)
    onSelect(next)
  }

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}：${displayValue}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        testID={testID}
        style={[
          styles.field,
          error ? styles.fieldError : null,
          disabled ? styles.fieldDisabled : null,
        ]}
      >
        <Text style={[styles.value, selected === undefined ? styles.placeholder : null]}>
          {displayValue}
        </Text>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!error && hint !== undefined ? <Text style={styles.hint}>{hint}</Text> : null}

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
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{label}</Text>
            <ScrollView
              style={styles.optionScroll}
              contentContainerStyle={styles.optionList}
              showsVerticalScrollIndicator={false}
            >
              {allowClear ? (
                <OptionRow
                  label={clearLabel}
                  selected={value === null}
                  onPress={() => choose(null)}
                />
              ) : null}
              {options.map((option) => (
                <OptionRow
                  key={option.value}
                  label={option.label}
                  selected={option.value === value}
                  onPress={() => choose(option.value)}
                />
              ))}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              onPress={() => setOpen(false)}
              style={styles.cancelButton}
            >
              <Text style={styles.cancelLabel}>取消</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  )
}

interface OptionRowProps {
  readonly label: string
  readonly selected: boolean
  readonly onPress: () => void
}

function OptionRow({ label, selected, onPress }: OptionRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.optionRow, selected ? styles.optionRowSelected : null]}
    >
      <Text style={[styles.optionLabel, selected ? styles.optionLabelSelected : null]}>
        {label}
      </Text>
      {selected ? <Text style={styles.check}>✓</Text> : null}
    </Pressable>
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
  fieldDisabled: { opacity: 0.5 },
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
    backgroundColor: colors.overlay,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '70%',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  modalTitle: { ...text.title, textAlign: 'center' },
  optionScroll: { flexGrow: 0 },
  optionList: { gap: spacing.xs },
  optionRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  optionRowSelected: { backgroundColor: colors.primarySoft },
  optionLabel: { ...text.body },
  optionLabelSelected: { color: colors.primary, fontWeight: '700' },
  check: { ...text.body, color: colors.primary, fontWeight: '700' },
  cancelButton: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelLabel: { ...text.body, color: colors.textMuted },
})
