import { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Goal, Wallet } from '../../../data/repos/types'
import { goalRepo } from '../../../data/repos/goals'
import type { Minor } from '../../../lib/money'
import { parseToMinor } from '../../../lib/money'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { EmptyState } from './components/EmptyState'
import { SelectField } from './components/SelectField'
import { SheetModal } from './components/SheetModal'
import { mutationErrorMessage } from './errors'
import { formatMoney, todayDateKey } from './format'
import { activeLedgerWallets, walletOptionLabel } from './goalFormat'
import { validateGoalDepositDraft } from './goalValidation'
import type {
  GoalDepositFormDraft,
  GoalDepositFormErrors,
  GoalDepositFormField,
} from './goalValidation'
import type { SelectOption } from './types'

/**
 * 存錢目標的「存入／提出」表單（2026-12-03 方案 A：真的從錢包扣錢）。
 *
 * 流程：
 * 1. 金額：正數＝存入（從錢包轉出）、負數＝提出（把錢轉回錢包），0 或空白擋掉。
 * 2. 錢包：只列**未歸檔、且屬於目前帳本**的錢包（`activeLedgerWallets`）。
 * 3. 日期：預設今天，用 ui 的日期滾輪。
 * 4. 備註：選填。
 *
 * 送出呼叫 `goalRepo.deposit(goalId, { amountMinor, walletId, occurredOn, note })`，
 * 由 repo 寫入一筆存款紀錄＋一筆轉帳交易並更新 savedMinor（0007）。
 * 成功後只回報 summary，重新載入目標列表與歷史交給 GoalList／畫面，
 * 避免這裡自己算 savedMinor（可能有版本衝突，見 §6.2）。
 */

interface GoalDepositSheetProps {
  readonly goal: Goal
  readonly ledgerId: string
  /** 該帳本的全部錢包（含已歸檔；下拉只會列未歸檔的） */
  readonly wallets: readonly Wallet[]
  readonly onClose: () => void
  /** 成功後回報方向與金額，由 GoalList 顯示提示、重新載入並更新歷史。 */
  readonly onSaved: (action: '存入' | '提出', amountMinor: Minor) => void
}

export function GoalDepositSheet({
  goal,
  ledgerId,
  wallets,
  onClose,
  onSaved,
}: GoalDepositSheetProps) {
  const selectableWallets = useMemo(
    () => activeLedgerWallets(wallets, ledgerId),
    [wallets, ledgerId],
  )

  const [draft, setDraft] = useState<GoalDepositFormDraft>(() => ({
    amount: '',
    walletId: selectableWallets[0]?.id ?? '',
    occurredOn: todayDateKey(),
    note: '',
  }))
  const [errors, setErrors] = useState<GoalDepositFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)

  // 錢包清單是非同步載入的（GoalList 可能在載入完成前就打開表單）：
  // 第一顆未歸檔錢包到了之後補進預設值，使用者不必手動再選一次。
  useEffect(() => {
    setDraft((previous) => {
      if (previous.walletId !== '') return previous
      const first = selectableWallets[0]
      return first === undefined ? previous : { ...previous, walletId: first.id }
    })
  }, [selectableWallets])

  const walletOptions = useMemo<readonly SelectOption<string>[]>(
    () => selectableWallets.map((wallet) => ({ label: walletOptionLabel(wallet), value: wallet.id })),
    [selectableWallets],
  )

  const selectedWallet = selectableWallets.find((wallet) => wallet.id === draft.walletId)
  const currencyMismatch =
    selectedWallet !== undefined && selectedWallet.currency !== goal.currency

  const previewMinor =
    draft.amount.trim().length === 0 ? null : parseToMinor(draft.amount, goal.currency)
  const preview =
    previewMinor === null || previewMinor === 0
      ? null
      : {
          amountMinor: previewMinor,
          direction: previewMinor > 0 ? ('存入' as const) : ('提出' as const),
          resultingSaved: goal.savedMinor + previewMinor,
        }
  const overWithdraw = preview !== null && preview.resultingSaved < 0

  function clearError(field: GoalDepositFormField) {
    setErrors((previous) => {
      if (previous[field] === undefined) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function updateField<K extends GoalDepositFormField>(
    field: K,
    value: GoalDepositFormDraft[K],
  ) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    clearError(field)
  }

  async function runSubmit(): Promise<void> {
    if (submitLock.current) return

    const result = validateGoalDepositDraft(
      draft,
      goal.currency,
      goal.savedMinor,
      selectableWallets,
    )
    if (!result.ok) {
      setErrors(result.errors)
      setServerError(null)
      return
    }

    const amountMinor = result.input.amountMinor
    const action = amountMinor > 0 ? '存入' : '提出'

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      await goalRepo.deposit(goal.id, {
        amountMinor,
        walletId: result.input.walletId,
        occurredOn: result.input.occurredOn,
        note: result.input.note,
      })
      onSaved(action, amountMinor)
    } catch (caught) {
      setServerError(mutationErrorMessage(action, caught))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const submitLabel =
    preview === null ? '確認' : preview.direction === '存入' ? '確認存入' : '確認提出'

  const footer = (
    <>
      <Button
        label="取消"
        variant="secondary"
        onPress={onClose}
        disabled={submitting}
        style={styles.flexButton}
      />
      <Button
        label={submitLabel}
        onPress={() => {
          void runSubmit()
        }}
        loading={submitting}
        disabled={selectableWallets.length === 0 || overWithdraw}
        style={styles.flexButton}
      />
    </>
  )

  return (
    <SheetModal
      title="存入／提出"
      subtitle={`目標：${goal.name}。已存 ${formatMoney(goal.savedMinor, goal.currency)}／目標 ${formatMoney(
        goal.targetMinor,
        goal.currency,
      )}。`}
      onClose={onClose}
      busy={submitting}
      footer={footer}
    >
      {serverError === null ? null : (
        <View style={styles.serverError}>
          <Text style={styles.serverErrorText}>{serverError}</Text>
        </View>
      )}

      {selectableWallets.length === 0 ? (
        <EmptyState
          title="還沒有可用的錢包"
          body="存入／提出會實際從錢包扣錢或把錢放回錢包，所以要先有一個未歸檔的錢包。請先關閉這個表單，到上面的「錢包」區塊新增。"
        />
      ) : (
        <>
          <TextField
            label={`金額（${goal.currency}）`}
            value={draft.amount}
            onChangeText={(value) => updateField('amount', value)}
            placeholder="例：500 或 -200"
            keyboardType="numbers-and-punctuation"
            maxLength={20}
            error={errors.amount ?? null}
            hint="正數＝存入（從錢包扣錢）、負數＝提出（把錢放回錢包），提出請在金額前加「-」；提出不能超過已存金額。"
          />

          {preview === null ? null : overWithdraw ? (
            <View style={styles.warningBox}>
              <Text style={styles.warningText}>
                提出金額不能超過已存金額（目前 {formatMoney(goal.savedMinor, goal.currency)}），
                請把負號金額改小一點。
              </Text>
            </View>
          ) : (
            <Text style={styles.preview}>
              本次{preview.direction} {formatMoney(Math.abs(preview.amountMinor), goal.currency)}
              {selectedWallet === undefined
                ? ''
                : preview.direction === '存入'
                  ? `（從「${selectedWallet.name}」扣款）`
                  : `（放回「${selectedWallet.name}」）`}
              {'\n'}
              {preview.direction === '存入' ? '存入後' : '提出後'}已存{' '}
              {formatMoney(preview.resultingSaved, goal.currency)}／目標{' '}
              {formatMoney(goal.targetMinor, goal.currency)}
            </Text>
          )}

          <SelectField
            label="錢包"
            value={draft.walletId === '' ? null : draft.walletId}
            options={walletOptions}
            onSelect={(value) => {
              if (value !== null) updateField('walletId', value)
            }}
            error={errors.walletId ?? null}
            hint={
              currencyMismatch && selectedWallet !== undefined
                ? `這個錢包是 ${selectedWallet.currency}，與目標幣別 ${goal.currency} 不同；目前不做換算，金額會直接加到目標進度（換算規則未定）。`
                : '只列出未歸檔、且屬於目前帳本的錢包。'
            }
            disabled={submitting}
          />

          <DateTimeField
            label="日期"
            mode="date"
            value={draft.occurredOn}
            onChange={(value) => updateField('occurredOn', value)}
            error={errors.occurredOn ?? null}
            hint="預設今天；補記舊紀錄可以往回選。"
          />

          <TextField
            label="備註（選填）"
            value={draft.note}
            onChangeText={(value) => updateField('note', value)}
            placeholder="例：這個月生活費剩下的"
            multiline
            numberOfLines={3}
          />
        </>
      )}
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  flexButton: { flex: 1 },
  preview: {
    ...text.caption,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    color: colors.primary,
  },
  warningBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  warningText: { ...text.caption, color: colors.danger },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
