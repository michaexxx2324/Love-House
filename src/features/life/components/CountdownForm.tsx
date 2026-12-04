import { useState } from 'react'
import { StyleSheet, Switch, Text, View } from 'react-native'

import type { NewCountdown } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { SheetModal } from '../../../ui/components/SheetModal'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { validateCountdownDraft } from '../countdownValidation'
import type { CountdownDraft, CountdownDraftErrors } from '../countdownValidation'

/**
 * 新增／編輯倒數的底部抽屜（PROJECT.md §4.3 M4.2）。
 *
 * 欄位：名稱、目標日期、每年重複、備註。
 * - 目標日期必填（可為過去＝已過天數，或未來＝倒數）。
 * - 「每年重複」適合生日、交往紀念日；2月29日在平年會以2月28日計算，
 *   這點寫在提示文字裡，避免使用者以為倒數消失了。
 *
 * 驗證委外給 countdownValidation.ts（純函式、有單元測試）。
 */

export interface CountdownFormProps {
  readonly mode: 'create' | 'edit'
  readonly initial: CountdownDraft
  readonly busy: boolean
  readonly onClose: () => void
  readonly onSubmit: (input: NewCountdown) => void
  /** 只有編輯模式才有（刪除確認在呼叫方做）。 */
  readonly onDelete?: () => void
}

export function CountdownForm({
  mode,
  initial,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: CountdownFormProps) {
  const [draft, setDraft] = useState<CountdownDraft>(initial)
  const [errors, setErrors] = useState<CountdownDraftErrors>({})

  const isEdit = mode === 'edit'

  function submit() {
    const result = validateCountdownDraft(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    onSubmit(result.value)
  }

  function patch(next: Partial<CountdownDraft>) {
    setDraft((current) => ({ ...current, ...next }))
  }

  return (
    <SheetModal
      title={isEdit ? '編輯倒數' : '新增倒數'}
      subtitle="兩人都看得到；目標日可以是未來（倒數）或過去（已過天數）。"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {isEdit && onDelete !== undefined ? (
            <Button
              label="刪除"
              variant="danger"
              onPress={onDelete}
              disabled={busy}
              style={styles.footerButton}
              testID="countdown-delete"
            />
          ) : null}
          <View style={styles.footerSpacer} />
          <Button
            label="取消"
            variant="secondary"
            onPress={onClose}
            disabled={busy}
            style={styles.footerButton}
          />
          <Button
            label={busy ? '儲存中…' : '儲存'}
            onPress={submit}
            loading={busy}
            style={styles.footerButton}
            testID="countdown-save"
          />
        </>
      }
    >
      <TextField
        label="名稱"
        value={draft.title}
        onChangeText={(title) => patch({ title })}
        placeholder="例如：交往紀念日、她的生日、日本旅行"
        error={errors.title ?? null}
        maxLength={220}
        autoFocus={!isEdit}
        returnKeyType="done"
        testID="countdown-title"
      />

      <DateTimeField
        label="目標日期"
        mode="date"
        value={draft.targetOn ?? ''}
        onChange={(targetOn) => patch({ targetOn })}
        error={errors.targetOn ?? null}
        hint="過去的日期會顯示「已過 N 天」，未到則顯示「還有 N 天」。"
        testID="countdown-target"
      />

      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.switchLabel}>每年重複</Text>
          <Text style={styles.switchHint}>
            生日、紀念日適合開啟；每年的同一個月日會自動倒數。2月29日在平年以2月28日計算。
          </Text>
        </View>
        <Switch
          accessibilityLabel="每年重複"
          value={draft.repeatsYearly}
          onValueChange={(repeatsYearly) => patch({ repeatsYearly })}
          disabled={busy}
          trackColor={{ false: colors.border, true: colors.primarySoft }}
          thumbColor={draft.repeatsYearly ? colors.primary : colors.surface}
          testID="countdown-repeat"
        />
      </View>

      <TextField
        label="備註（可留空）"
        value={draft.notes}
        onChangeText={(notes) => patch({ notes })}
        placeholder="補充說明"
        error={errors.notes ?? null}
        multiline
        numberOfLines={3}
        maxLength={2100}
        testID="countdown-notes"
      />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  footerButton: { flex: 1, minHeight: 44 },
  footerSpacer: { width: spacing.sm },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  switchText: { flex: 1, gap: spacing.xs },
  switchLabel: { ...text.body, fontWeight: '600' },
  switchHint: { ...text.caption },
})
