import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { NewTodo } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { SheetModal } from '../../../ui/components/SheetModal'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { validateTodoDraft } from '../validation'
import type { TodoDraft, TodoDraftErrors } from '../validation'

/**
 * 新增／編輯待辦的底部抽屜（PROJECT.md §4.3）。
 *
 * 欄位刻意精簡到四個：內容、備註、到期日、指派給誰。
 * - 到期日可以不填（未定日期）。
 * - 指派有不指定／我／對方三種；成員清單載入不到對方時，「對方」停用而不是隱藏，
 *   讓使用者知道這個功能存在但目前用不到。
 *
 * 驗證委外給 src/features/life/validation.ts（純函式、有單元測試），
 * 這裡只負責把錯誤顯示在對應欄位下方。
 */

export interface TodoFormProps {
  readonly mode: 'create' | 'edit'
  readonly initial: TodoDraft
  readonly memberIds: readonly string[]
  readonly viewerUserId: string | null
  readonly partnerUserId: string | null
  /** 顯示名稱（自訂名稱或「我／對方」）。 */
  readonly viewerLabel: string
  readonly partnerLabel: string
  readonly busy: boolean
  readonly onClose: () => void
  readonly onSubmit: (input: NewTodo) => void
  /** 只有編輯模式才有（刪除確認在呼叫方做）。 */
  readonly onDelete?: () => void
}

export function TodoForm({
  mode,
  initial,
  memberIds,
  viewerUserId,
  partnerUserId,
  viewerLabel,
  partnerLabel,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: TodoFormProps) {
  const [draft, setDraft] = useState<TodoDraft>(initial)
  const [errors, setErrors] = useState<TodoDraftErrors>({})

  function submit() {
    // 成員清單可能還在載入（或載入失敗）；空的清單不能拿來比對，
    // 否則「指派給自己」會被誤判成非成員。實際權限由 RLS 檢查（0008）。
    const result = validateTodoDraft(
      draft,
      memberIds.length === 0 ? {} : { memberIds },
    )
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    onSubmit(result.value)
  }

  function patch(next: Partial<TodoDraft>) {
    setDraft((current) => ({ ...current, ...next }))
  }

  const isEdit = mode === 'edit'

  return (
    <SheetModal
      title={isEdit ? '編輯待辦' : '新增待辦'}
      subtitle="兩人都看得到這一項；指派只是標記誰負責。"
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
              testID="todo-delete"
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
            testID="todo-save"
          />
        </>
      }
    >
      <TextField
        label="待辦內容"
        value={draft.title}
        onChangeText={(title) => patch({ title })}
        placeholder="例如：買牛奶、交電費"
        error={errors.title ?? null}
        maxLength={220}
        autoFocus={!isEdit}
        returnKeyType="done"
        testID="todo-title"
      />

      <TextField
        label="備註（可留空）"
        value={draft.notes}
        onChangeText={(notes) => patch({ notes })}
        placeholder="補充說明"
        error={errors.notes ?? null}
        multiline
        numberOfLines={3}
        maxLength={2100}
        testID="todo-notes"
      />

      <DateTimeField
        label="到期日"
        mode="date"
        value={draft.dueOn ?? ''}
        onChange={(dueOn) => patch({ dueOn })}
        onClear={() => patch({ dueOn: null })}
        clearLabel="清除到期日"
        error={errors.dueOn ?? null}
        hint="留空＝未定日期；分組依這一天計算。"
        testID="todo-due-on"
      />

      <View style={styles.assigneeBlock}>
        <Text style={styles.assigneeLabel}>指派給</Text>
        <View style={styles.chipRow}>
          <AssigneeChip
            label="不指定"
            selected={draft.assigneeUserId === null}
            disabled={busy}
            onPress={() => patch({ assigneeUserId: null })}
          />
          <AssigneeChip
            label={viewerLabel}
            selected={
              draft.assigneeUserId !== null && draft.assigneeUserId === viewerUserId
            }
            disabled={busy || viewerUserId === null}
            onPress={() => {
              if (viewerUserId !== null) patch({ assigneeUserId: viewerUserId })
            }}
          />
          <AssigneeChip
            label={partnerLabel}
            selected={
              draft.assigneeUserId !== null && draft.assigneeUserId === partnerUserId
            }
            disabled={busy || partnerUserId === null}
            onPress={() => {
              if (partnerUserId !== null) patch({ assigneeUserId: partnerUserId })
            }}
          />
        </View>
        {errors.assigneeUserId === undefined ? null : (
          <Text style={styles.error}>{errors.assigneeUserId}</Text>
        )}
        {partnerUserId === null ? (
          <Text style={styles.hint}>暫時讀不到對方資料，現在只能指派給自己或不指定。</Text>
        ) : null}
      </View>
    </SheetModal>
  )
}

interface AssigneeChipProps {
  readonly label: string
  readonly selected: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}

function AssigneeChip({ label, selected, disabled, onPress }: AssigneeChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`指派給${label}`}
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
  assigneeBlock: { gap: spacing.sm },
  assigneeLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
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
  hint: { ...text.caption },
})
