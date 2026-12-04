import { useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Wallet } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import type { Minor } from '../../../lib/money'
import { adjustmentNote } from '../../../lib/ledger/reconcile'
import { Button } from '../../../ui/components/Button'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { MoneyRow } from './components/MoneyRow'
import { SheetModal } from './components/SheetModal'
import { mutationErrorMessage } from './errors'
import { formatMoney, todayDateKey } from './format'
import {
  adjustmentPreviewText,
  validateReconcileDraft,
} from './reconcileDraft'
import type { ReconcileDraft, ReconcileErrors } from './reconcileDraft'

/**
 * 錢包對帳（PROJECT.md §7.3-2、§7.3-3）。
 *
 * 流程：
 * 1. 顯示「目前計算餘額」（呼叫方用 walletBalanceMinor 算好傳入，畫面不加總）。
 * 2. 使用者輸入「實際餘額」；即時用 lib/ledger/reconcile.planAdjustment 預覽差額。
 * 3. 差額 0＝對得上，不建立任何分錄；正差額＝收入調整、負差額＝支出調整。
 * 4. 送出建立**調整分錄**（transactionRepo.create），成功後由畫面關閉並重新載入。
 *
 * 為什麼不直接改餘額：餘額一律由「期初 + 交易」推導（§7.3-2），
 * 直接改數字會讓歷史帳目與餘額永遠對不上，也失去審計依據。
 * 這裡的說明文字會明確告訴使用者「不會直接改餘額」。
 */

interface ReconcileSheetProps {
  readonly ledgerId: string
  readonly wallet: Wallet
  /** 目前計算餘額（期初 + 該錢包全部交易），由畫面用 walletBalanceMinor 算好。 */
  readonly computedMinor: Minor
  readonly onClose: () => void
  /** 建立調整分錄成功後由畫面關閉並重新載入。 */
  readonly onSaved: () => void
}

export function ReconcileSheet({
  ledgerId,
  wallet,
  computedMinor,
  onClose,
  onSaved,
}: ReconcileSheetProps) {
  const [draft, setDraft] = useState<ReconcileDraft>({ actual: '' })
  const [errors, setErrors] = useState<ReconcileErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)

  /**
   * 即時驗證與預覽：同一支純函式（validateReconcileDraft）同時給出
   * 差額計畫與中文錯誤，畫面不必自己判斷正負。
   */
  const live = useMemo(
    () => validateReconcileDraft(draft, wallet.currency, computedMinor),
    [draft, wallet.currency, computedMinor],
  )

  const trimmedActual = draft.actual.trim()
  // 尚未輸入時不先報錯（空白是預設狀態，不是使用者的錯）。
  const liveFormatError =
    trimmedActual.length > 0 && !live.ok ? (live.errors.actual ?? null) : null
  const inputError = errors.actual ?? liveFormatError
  const plan = live.ok ? live.plan : null

  function handleChange(value: string) {
    setDraft({ actual: value })
    if (errors.actual !== undefined) setErrors({})
  }

  async function runSubmit(): Promise<void> {
    if (submitLock.current) return

    const result = validateReconcileDraft(draft, wallet.currency, computedMinor)
    if (!result.ok) {
      setErrors(result.errors)
      setServerError(null)
      return
    }

    const kind = result.plan.kind
    if (kind === null) {
      setErrors({ actual: '對得上，不需要調整' })
      return
    }

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      await transactionRepo.create(ledgerId, {
        walletId: wallet.id,
        categoryId: null,
        kind,
        amountMinor: result.plan.amountMinor,
        currency: wallet.currency,
        fxRate: 1,
        baseAmountMinor: result.plan.amountMinor,
        occurredOn: todayDateKey(),
        note: adjustmentNote(result.plan.deltaMinor),
        attribution: 'self',
        splitRatio: 0.5,
      })
      onSaved()
    } catch (caught) {
      setServerError(mutationErrorMessage('建立對帳調整分錄', caught))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const submitLabel =
    plan === null || plan.kind === null
      ? '建立調整分錄'
      : plan.kind === 'income'
        ? '建立收入調整'
        : '建立支出調整'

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
        disabled={plan === null || plan.kind === null}
        style={styles.flexButton}
      />
    </>
  )

  return (
    <SheetModal
      title="錢包對帳"
      subtitle={`${wallet.name}（${wallet.currency}）。這會建立一筆調整分錄，不會直接改餘額。`}
      onClose={onClose}
      busy={submitting}
      footer={footer}
    >
      {serverError === null ? null : (
        <View style={styles.serverError}>
          <Text style={styles.serverErrorText}>{serverError}</Text>
        </View>
      )}

      <MoneyRow
        label="目前計算餘額"
        amountMinor={computedMinor}
        currency={wallet.currency}
        note="期初 + 所有交易"
        strong
      />

      <TextField
        label={`實際餘額（${wallet.currency}）`}
        value={draft.actual}
        onChangeText={handleChange}
        placeholder="例：1234.56 或 -500"
        keyboardType="numbers-and-punctuation"
        maxLength={20}
        error={inputError}
        hint={
          inputError === null
            ? '填你在錢包／銀行實際看到的餘額；負數（例如信用卡欠款）也可以。'
            : undefined
        }
      />

      {plan === null ? (
        <Text style={styles.hint}>
          輸入實際餘額後，這裡會即時顯示差額，以及會建立哪一種調整分錄。
        </Text>
      ) : (
        <Text style={[styles.preview, plan.kind === null ? styles.previewMatched : null]}>
          {adjustmentPreviewText(plan, wallet.currency)}
          {plan.kind === null
            ? ''
            : `\n差額 ${formatMoney(plan.deltaMinor, wallet.currency)}，會記成一筆${
                plan.kind === 'income' ? '收入' : '支出'
              }調整（未分類、日期為今天）；原本的交易不會被改動。`}
        </Text>
      )}

      <Text style={styles.caption}>
        這是調整分錄，不會直接改餘額：餘額一律由「期初 + 交易」推導（§7.3-2），
        差額用一筆調整分錄補上，歷史帳目才對得上。這筆調整會留在交易列表與審計紀錄裡。
      </Text>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  flexButton: { flex: 1 },
  hint: { ...text.caption },
  preview: {
    ...text.caption,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    color: colors.primary,
  },
  previewMatched: {
    backgroundColor: colors.surfaceMuted,
    color: colors.success,
  },
  caption: { ...text.caption },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
