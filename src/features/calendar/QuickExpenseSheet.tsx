import { useMemo, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'

import type { Category, Wallet } from '../../data/repos/types'
import { Button } from '../../ui/components/Button'
import { TextField } from '../../ui/components/TextField'
import { colors } from '../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../ui/tokens/spacing'
import { text } from '../../ui/tokens/typography'
import { PickerField } from './components/PickerField'
import type { PickerOption } from './components/PickerField'
import { errorMessage } from './errors'
import { formatFullDate } from './format'
import {
  QUICK_EXPENSE_NOTE_MAX_LENGTH,
  validateQuickExpense,
} from './quickExpense'
import type { QuickExpenseErrors } from './quickExpense'

/**
 * 從日曆快速記一筆支出（M3.2、PROJECT.md §4.2.2）。
 *
 * 刻意做成「精簡版」而不是重用記帳表單：features 不得互相 import（§8），
 * 而且日曆只需要最少的欄位——金額、錢包、分類、備註；日期固定是選取的那一天。
 *
 * 呈現比照 MonthPicker：transparent + 卡片 + 取消／儲存。
 * **不做下滑關閉手勢**（§6.13 已定案在 Expo Go + RN 0.88 放棄該手勢），
 * 只用「✕／點背景／取消」關閉。
 *
 * 金額驗證在 quickExpense.ts 的純函式，這裡只負責排版與錯誤顯示。
 */

export interface QuickExpenseInput {
  readonly occurredOn: string
  readonly amountMinor: number
  readonly walletId: string
  readonly categoryId: string | null
  readonly note: string | null
}

interface QuickExpenseSheetProps {
  readonly visible: boolean
  /** 固定日期（YYYY-MM-DD），由日曆選取日帶入，不讓使用者改 */
  readonly dateKey: string
  /** 只有未歸檔的錢包（呼叫端已過濾） */
  readonly wallets: readonly Wallet[]
  /** 我的個人帳本的分類；只會列支出分類 */
  readonly categories: readonly Category[]
  readonly onCancel: () => void
  /** 成功才 resolve；失敗請 throw，表單會顯示中文錯誤 */
  readonly onSubmit: (input: QuickExpenseInput) => Promise<void>
}

export function QuickExpenseSheet({
  visible,
  dateKey,
  wallets,
  categories,
  onCancel,
  onSubmit,
}: QuickExpenseSheetProps) {
  const [amount, setAmount] = useState('')
  const [walletId, setWalletId] = useState<string>(() => wallets[0]?.id ?? '')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<QuickExpenseErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  /** 防止連點兩下送出兩筆（state 更新前同一個 tick 內仍可能重入）。 */
  const submitLock = useRef(false)

  const walletOptions = useMemo<readonly PickerOption<string>[]>(
    () =>
      wallets.map((wallet) => ({
        label: `${wallet.name}（${wallet.currency}）`,
        value: wallet.id,
      })),
    [wallets],
  )

  const categoryOptions = useMemo<readonly PickerOption<string>[]>(
    () =>
      categories
        .filter((category) => category.kind === 'expense')
        .map((category) => ({ label: category.name, value: category.id })),
    [categories],
  )

  const selectedWallet = wallets.find((wallet) => wallet.id === walletId)
  const currency = selectedWallet?.currency ?? 'HKD'

  function clearError(field: keyof QuickExpenseErrors) {
    setErrors((previous) => {
      if (previous[field] === undefined) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function handleClose() {
    if (submitLock.current || submitting) return
    onCancel()
  }

  async function handleSave(): Promise<void> {
    if (submitLock.current || submitting) return

    const result = validateQuickExpense(
      { amount, walletId, categoryId, note },
      wallets,
    )
    if (!result.ok) {
      setErrors(result.errors)
      setServerError(null)
      return
    }

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      await onSubmit({
        occurredOn: dateKey,
        amountMinor: result.amountMinor,
        walletId,
        categoryId,
        note: result.note,
      })
      // 成功後由呼叫端關閉表單（visible → false），這裡不自行 setState。
    } catch (caught) {
      setServerError(`記帳失敗：${errorMessage(caught)}`)
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="關閉記帳表單"
          onPress={handleClose}
        />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardWrap}
        >
          <View style={styles.card}>
            <View style={styles.header}>
              <View style={styles.headerText}>
                <Text style={styles.title}>記一筆</Text>
                <Text style={styles.subtitle}>
                  {formatFullDate(dateKey)}・只記進我的個人帳本
                </Text>
                <Text style={styles.dateHint}>日期固定為選取的這一天，不能在這裡改。</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="關閉"
                hitSlop={hitSlop}
                onPress={handleClose}
                disabled={submitting}
                style={styles.closeButton}
              >
                <Text style={styles.closeLabel}>✕</Text>
              </Pressable>
            </View>

            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {wallets.length === 0 ? (
                <View style={styles.emptyBlock}>
                  <Text style={styles.emptyTitle}>還沒有可用的錢包</Text>
                  <Text style={styles.emptyBody}>
                    記帳前要先有一個未歸檔的錢包（現金、銀行或信用卡）。
                    請先到「本地」分頁新增錢包，再回來從日曆記一筆。
                  </Text>
                </View>
              ) : (
                <>
                  {serverError === null ? null : (
                    <View style={styles.serverError}>
                      <Text style={styles.serverErrorText}>{serverError}</Text>
                    </View>
                  )}

                  <TextField
                    label={`金額（${currency}）`}
                    value={amount}
                    onChangeText={(value) => {
                      setAmount(value)
                      clearError('amount')
                    }}
                    placeholder="例：128.50"
                    keyboardType="decimal-pad"
                    error={errors.amount ?? null}
                    hint="大於 0；幣別跟著選定的錢包。"
                  />

                  <PickerField
                    label="錢包"
                    value={walletId === '' ? null : walletId}
                    options={walletOptions}
                    onSelect={(value) => {
                      if (value === null) return
                      setWalletId(value)
                      clearError('walletId')
                    }}
                    placeholder="請選擇錢包"
                    error={errors.walletId ?? null}
                    disabled={submitting}
                  />

                  <PickerField
                    label="分類"
                    value={categoryId}
                    options={categoryOptions}
                    onSelect={(value) => setCategoryId(value)}
                    allowClear
                    clearLabel="未分類"
                    placeholder={
                      categoryOptions.length === 0 ? '還沒有支出分類（可留空）' : '請選擇'
                    }
                    disabled={submitting}
                  />

                  <TextField
                    label="備註（選填）"
                    value={note}
                    onChangeText={(value) => {
                      setNote(value)
                      clearError('note')
                    }}
                    placeholder="例：市場晚餐"
                    multiline
                    numberOfLines={2}
                    maxLength={QUICK_EXPENSE_NOTE_MAX_LENGTH}
                    error={errors.note ?? null}
                  />
                </>
              )}
            </ScrollView>

            <View style={styles.footer}>
              <Button
                label="取消"
                variant="secondary"
                onPress={handleClose}
                disabled={submitting}
                style={styles.flexButton}
              />
              <Button
                label="儲存"
                onPress={() => {
                  void handleSave()
                }}
                loading={submitting}
                disabled={wallets.length === 0}
                style={styles.flexButton}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: colors.overlay,
  },
  keyboardWrap: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: '100%',
    maxHeight: '100%',
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerText: { flex: 1, gap: spacing.xs },
  title: { ...text.title },
  subtitle: { ...text.caption },
  dateHint: { ...text.caption, color: colors.primary },
  closeButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
  },
  closeLabel: { ...text.body, color: colors.textMuted, fontWeight: '700' },
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { padding: spacing.lg, gap: spacing.lg },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  flexButton: { flex: 1 },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
  emptyBlock: { gap: spacing.sm, paddingVertical: spacing.md },
  emptyTitle: { ...text.bodyLarge, fontWeight: '600' },
  emptyBody: { ...text.caption },
})
