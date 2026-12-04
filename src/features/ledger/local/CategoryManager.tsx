import { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'

import type { Category } from '../../../data/repos/types'
import { categoryRepo } from '../../../data/repos/categories'
import { Button } from '../../../ui/components/Button'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './components/ChoiceChips'
import { EmptyState } from './components/EmptyState'
import { SheetModal } from './components/SheetModal'
import { mutationErrorMessage } from './errors'
import type { SelectOption } from './types'

/**
 * 分類管理（PROJECT.md §4.2.2「分類」、§7.3-6）。
 *
 * 契約裡的分類只有 `name` / `kind`（以及選填的 icon / color），
 * 所以這裡只做「清單＋新增＋刪除」；改色與圖示等 M2 之後再說，不假裝有。
 *
 * 規則：
 * - 收入與支出分開（§4.2.2），新增時必須指定是哪一種。
 * - 同類型不可同名（本地先擋，訊息明確）。
 * - 刪除走 `categoryRepo.softDelete`：只標記 deleted_at，**既有交易的 categoryId
 *   仍然指向它**，不會被孤兒化（§7.3-6）。刪除後分類清單／新交易選單不再顯示它；
 *   既有交易仍保留分類連結，本次使用期間也會由 local.tsx 的快取保留名稱，
 *   不會一刪就變成「已刪除的分類」。
 */

const MAX_NAME_LENGTH = 20

const KIND_OPTIONS: readonly SelectOption<'expense' | 'income'>[] = [
  { label: '支出', value: 'expense' },
  { label: '收入', value: 'income' },
]

interface CategoryManagerProps {
  readonly ledgerId: string
  readonly categories: readonly Category[]
  readonly onClose: () => void
  /** 新增／刪除成功後請畫面重新載入（分類清單會由外層更新） */
  readonly onChanged: () => void
  /** 刪除成功後把分類交給外層保留名稱（既有交易仍要顯示它） */
  readonly onDeleted: (category: Category) => void
}

export function CategoryManager({
  ledgerId,
  categories,
  onClose,
  onChanged,
  onDeleted,
}: CategoryManagerProps) {
  const [kind, setKind] = useState<'expense' | 'income'>('expense')
  const [name, setName] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const busy = submitting || deletingId !== null

  const expenseCategories = useMemo(
    () => categories.filter((category) => category.kind === 'expense'),
    [categories],
  )
  const incomeCategories = useMemo(
    () => categories.filter((category) => category.kind === 'income'),
    [categories],
  )

  async function runCreate(): Promise<void> {
    if (busy) return

    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setFieldError('請輸入分類名稱')
      return
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setFieldError(`名稱最多 ${MAX_NAME_LENGTH} 個字`)
      return
    }
    const duplicated = categories.some(
      (category) =>
        category.kind === kind && category.name.trim().toLowerCase() === trimmed.toLowerCase(),
    )
    if (duplicated) {
      setFieldError(`「${trimmed}」已經是${kind === 'income' ? '收入' : '支出'}分類`)
      return
    }

    setFieldError(null)
    setServerError(null)
    setSubmitting(true)

    try {
      await categoryRepo.create(ledgerId, { name: trimmed, kind })
      setName('')
      setNotice(`已新增「${trimmed}」`)
      onChanged()
    } catch (caught) {
      setServerError(mutationErrorMessage('新增分類', caught))
    } finally {
      setSubmitting(false)
    }
  }

  function confirmDelete(category: Category) {
    if (busy) return

    Alert.alert(
      '刪除分類',
      `確定刪除「${category.name}」？\n\n刪除後，分類清單與新交易選單不會再顯示它；既有交易仍保留分類名稱，不會變成孤兒（§7.3-6）。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void runDelete(category)
          },
        },
      ],
    )
  }

  async function runDelete(category: Category): Promise<void> {
    if (busy) return

    setServerError(null)
    setDeletingId(category.id)

    try {
      await categoryRepo.softDelete(category.id)
      // 先交給外層保留名稱，再重新載入；否則重新載入後分類就從 categories 消失。
      onDeleted(category)
      setNotice(`已刪除「${category.name}」。既有交易仍保留分類名稱。`)
      onChanged()
    } catch (caught) {
      setServerError(mutationErrorMessage('刪除分類', caught))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <SheetModal
      title="分類管理"
      subtitle="收入與支出分開；刪除分類只會讓它從選單消失，既有交易仍保留分類名稱（§7.3-6）。"
      onClose={onClose}
      busy={busy}
      footer={
        <Button
          label="關閉"
          variant="secondary"
          onPress={onClose}
          disabled={busy}
          style={styles.flexButton}
        />
      }
    >
      {serverError === null ? null : (
        <View style={styles.serverError}>
          <Text style={styles.serverErrorText}>{serverError}</Text>
        </View>
      )}

      {notice === null ? null : <Text style={styles.notice}>{notice}</Text>}

      <CategoryGroup
        title="支出分類"
        categories={expenseCategories}
        onDelete={confirmDelete}
        deletingId={deletingId}
        busy={busy}
      />
      <CategoryGroup
        title="收入分類"
        categories={incomeCategories}
        onDelete={confirmDelete}
        deletingId={deletingId}
        busy={busy}
      />

      <View style={styles.addSection}>
        <Text style={styles.fieldLabel}>新增分類</Text>

        <ChoiceChips
          options={KIND_OPTIONS}
          value={kind}
          onChange={(next) => {
            setKind(next)
            setFieldError(null)
            setNotice(null)
          }}
          disabled={busy}
        />

        <TextField
          label="名稱"
          value={name}
          onChangeText={(value) => {
            setName(value)
            setFieldError(null)
          }}
          placeholder="例：飲食、交通、家用"
          maxLength={MAX_NAME_LENGTH}
          error={fieldError}
        />

        <Button
          label="新增分類"
          onPress={() => {
            void runCreate()
          }}
          loading={submitting}
          disabled={deletingId !== null}
        />
      </View>
    </SheetModal>
  )
}

interface CategoryGroupProps {
  readonly title: string
  readonly categories: readonly Category[]
  readonly onDelete: (category: Category) => void
  readonly deletingId: string | null
  readonly busy: boolean
}

function CategoryGroup({ title, categories, onDelete, deletingId, busy }: CategoryGroupProps) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{title}</Text>
      {categories.length === 0 ? (
        <EmptyState
          compact
          title={`還沒有${title.replace('分類', '')}分類`}
          body="在下面新增一個，記帳時就能選。"
        />
      ) : (
        <View style={styles.chipList}>
          {categories.map((category) => {
            const deleting = deletingId === category.id
            return (
              <View key={category.id} style={styles.chip}>
                <Text style={styles.chipLabel}>{category.name}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`刪除分類 ${category.name}`}
                  accessibilityState={{ disabled: busy, busy: deleting }}
                  disabled={busy}
                  hitSlop={hitSlop}
                  onPress={() => onDelete(category)}
                  style={({ pressed }) => [
                    styles.chipDelete,
                    pressed && !busy ? styles.pressed : null,
                    busy ? styles.chipDeleteDisabled : null,
                  ]}
                >
                  <Text style={styles.chipDeleteLabel}>{deleting ? '刪除中…' : '刪除'}</Text>
                </Pressable>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  flexButton: { flex: 1 },
  group: { gap: spacing.sm },
  groupTitle: { ...text.bodyLarge, fontWeight: '600' },
  chipList: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipLabel: { ...text.body },
  chipDelete: {
    minHeight: 24,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.dangerSoft,
  },
  chipDeleteDisabled: { opacity: 0.5 },
  chipDeleteLabel: { ...text.caption, color: colors.danger, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  addSection: {
    gap: spacing.md,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  notice: { ...text.caption, color: colors.success },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
