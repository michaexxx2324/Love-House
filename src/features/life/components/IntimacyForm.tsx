import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { NewIntimacyLog } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { SheetModal } from '../../../ui/components/SheetModal'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { INTIMACY_MOODS, validateIntimacyDraft } from '../privateLogValidation'
import type { IntimacyDraft, IntimacyDraftErrors } from '../privateLogValidation'

/**
 * 新增／編輯親密記錄的底部抽屜（PROJECT.md §4.3 M4.3）。
 *
 * 欄位：日期、心情（不填＋四個固定選項）、備註。
 * 心情刻意用固定選項而不是自由輸入：顯示與日後篩選才不會一團亂。
 * 這一區兩人共享（Q26），不加第二道 PIN，裝置層靠 app 鎖（§6.8）。
 */

export interface IntimacyFormProps {
  readonly mode: 'create' | 'edit'
  readonly initial: IntimacyDraft
  readonly todayKey: string
  readonly busy: boolean
  readonly onClose: () => void
  readonly onSubmit: (input: NewIntimacyLog) => void
  readonly onDelete?: () => void
}

export function IntimacyForm({
  mode,
  initial,
  todayKey,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: IntimacyFormProps) {
  const [draft, setDraft] = useState<IntimacyDraft>(initial)
  const [errors, setErrors] = useState<IntimacyDraftErrors>({})
  const isEdit = mode === 'edit'

  function submit() {
    const result = validateIntimacyDraft(draft, todayKey)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    onSubmit(result.value)
  }

  return (
    <SheetModal
      title={isEdit ? '編輯記錄' : '新增記錄'}
      subtitle="只有你們兩人看得到；不進任何統計。"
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
              testID="intimacy-delete"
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
            testID="intimacy-save"
          />
        </>
      }
    >
      <DateTimeField
        label="日期"
        mode="date"
        value={draft.occurredOn ?? ''}
        onChange={(occurredOn) => setDraft((current) => ({ ...current, occurredOn }))}
        error={errors.occurredOn ?? null}
        hint="選今天或之前的日期。"
        testID="intimacy-date"
      />

      <View style={styles.moodBlock}>
        <Text style={styles.label}>心情（可留空）</Text>
        <View style={styles.chipRow}>
          <MoodChip
            label="不填"
            selected={draft.mood === null}
            disabled={busy}
            onPress={() => setDraft((current) => ({ ...current, mood: null }))}
          />
          {INTIMACY_MOODS.map((mood) => (
            <MoodChip
              key={mood}
              label={mood}
              selected={draft.mood === mood}
              disabled={busy}
              onPress={() => setDraft((current) => ({ ...current, mood }))}
            />
          ))}
        </View>
        {errors.mood === undefined ? null : <Text style={styles.error}>{errors.mood}</Text>}
      </View>

      <TextField
        label="備註（可留空）"
        value={draft.note}
        onChangeText={(note) => setDraft((current) => ({ ...current, note }))}
        placeholder="想記下的話"
        error={errors.note ?? null}
        multiline
        numberOfLines={3}
        maxLength={2100}
        testID="intimacy-note"
      />
    </SheetModal>
  )
}

interface MoodChipProps {
  readonly label: string
  readonly selected: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}

function MoodChip({ label, selected, disabled, onPress }: MoodChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`心情：${label}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.chip,
        selected ? styles.chipSelected : null,
        disabled ? styles.chipDisabled : null,
      ]}
    >
      <Text style={[styles.chipLabel, selected ? styles.chipLabelSelected : null]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  footerButton: { flex: 1, minHeight: 44 },
  footerSpacer: { width: spacing.sm },
  moodBlock: { gap: spacing.sm },
  label: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipDisabled: { opacity: 0.4 },
  chipLabel: { ...text.body, color: colors.text },
  chipLabelSelected: { color: colors.primary, fontWeight: '700' },
  error: { ...text.caption, color: colors.danger },
})
