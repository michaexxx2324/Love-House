import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { NewPeriodLog } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { SheetModal } from '../../../ui/components/SheetModal'
import { TextField } from '../../../ui/components/TextField'
import { spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { validatePeriodDraft } from '../privateLogValidation'
import type { PeriodDraft, PeriodDraftErrors } from '../privateLogValidation'

/**
 * 新增／編輯經期記錄的底部抽屜（PROJECT.md §4.3 M4.3）。
 *
 * 只記「開始日＋備註」：週期長度、下次預測、易孕期都在 periodMath.ts 算。
 * 日期不可晚於今天（記錄已發生的事）；免責文字由摘要卡固定顯示。
 */

export interface PeriodFormProps {
  readonly mode: 'create' | 'edit'
  readonly initial: PeriodDraft
  readonly todayKey: string
  readonly busy: boolean
  readonly onClose: () => void
  readonly onSubmit: (input: NewPeriodLog) => void
  readonly onDelete?: () => void
}

export function PeriodForm({
  mode,
  initial,
  todayKey,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: PeriodFormProps) {
  const [draft, setDraft] = useState<PeriodDraft>(initial)
  const [errors, setErrors] = useState<PeriodDraftErrors>({})
  const isEdit = mode === 'edit'

  function submit() {
    const result = validatePeriodDraft(draft, todayKey)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    onSubmit(result.value)
  }

  return (
    <SheetModal
      title={isEdit ? '編輯經期記錄' : '記錄經期'}
      subtitle="只記開始日；週期長度與下次預測由最近幾次記錄自動估算。"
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
              testID="period-delete"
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
            testID="period-save"
          />
        </>
      }
    >
      <DateTimeField
        label="開始日"
        mode="date"
        value={draft.startedOn ?? ''}
        onChange={(startedOn) => setDraft((current) => ({ ...current, startedOn }))}
        error={errors.startedOn ?? null}
        hint="選今天或之前的日期。"
        testID="period-started-on"
      />

      <TextField
        label="備註（可留空）"
        value={draft.note}
        onChangeText={(note) => setDraft((current) => ({ ...current, note }))}
        placeholder="例如：第一天、肚子痛"
        error={errors.note ?? null}
        multiline
        numberOfLines={3}
        maxLength={2100}
        testID="period-note"
      />

      <Text style={styles.hint}>一次經期只需記開始日；同一天重複輸入不會影響估算。</Text>
    </SheetModal>
  )
}

/** 空白草稿（預設今天）；匯出給 life.tsx 用。 */
export function periodDraftForToday(todayKey: string): PeriodDraft {
  return { startedOn: todayKey, note: '' }
}

const styles = StyleSheet.create({
  footerButton: { flex: 1, minHeight: 44 },
  footerSpacer: { width: spacing.sm },
  hint: { ...text.caption },
})
