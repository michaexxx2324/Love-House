import { useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Wallet, WalletType } from '../../../data/repos/types'
import { walletRepo } from '../../../data/repos/wallets'
import { currencyOptions } from '../../../lib/currency'
import { formatMinor } from '../../../lib/money'
import { Button } from '../../../ui/components/Button'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './components/ChoiceChips'
import { SelectField } from './components/SelectField'
import { SheetModal } from './components/SheetModal'
import { mutationErrorMessage } from './errors'
import { walletTypeOptions } from './format'
import type { WalletFormDraft, WalletFormErrors, WalletFormField } from './types'
import { validateWalletDraft } from './validation'

/**
 * 新增／編輯錢包（PROJECT.md §4.2.2「錢包」、§7.3-2、§7.4）。
 *
 * 只讓使用者填**期初餘額**：當前餘額一律由「期初 + 交易」推算
 * （lib/ledger/balance.ts），不提供直接填當前餘額的欄位，
 * 否則帳目與餘額會永遠對不上。
 *
 * 負債用錢包模型（§7.4）：信用卡欠款＝信用卡錢包負餘額，
 * 「爭人錢／人爭你錢」＝應付／應收錢包，所以期初餘額可以是負數。
 *
 * 樂觀鎖（§6.2）：編輯時帶 `wallet.version`（從清單讀到的那一版）。
 * 版本不符＝另一部裝置剛改過，repo 會拋 ConflictError，
 * 這裡翻成中文並請使用者重新整理後再改，**不自動覆蓋**。
 */

interface WalletFormProps {
  readonly ledgerId: string
  /** null = 新增 */
  readonly wallet: Wallet | null
  readonly defaultCurrency: string
  readonly onCancel: () => void
  /** 新增或修改成功後由畫面重新載入 */
  readonly onSaved: () => void
}

export function WalletForm({
  ledgerId,
  wallet,
  defaultCurrency,
  onCancel,
  onSaved,
}: WalletFormProps) {
  const editing = wallet !== null

  const [draft, setDraft] = useState<WalletFormDraft>(() => ({
    name: wallet?.name ?? '',
    type: wallet?.type ?? 'cash',
    currency: wallet?.currency ?? defaultCurrency,
    openingBalance:
      wallet === null ? '0' : formatMinor(wallet.openingBalanceMinor, wallet.currency),
  }))
  const [errors, setErrors] = useState<WalletFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)

  function clearError(field: WalletFormField) {
    setErrors((previous) => {
      if (previous[field] === undefined) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function updateField<K extends WalletFormField>(field: K, value: WalletFormDraft[K]) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    clearError(field)
  }

  function handleTypeChange(type: WalletType) {
    updateField('type', type)
  }


  async function runSubmit(): Promise<void> {
    if (submitLock.current) return

    const result = validateWalletDraft(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      if (wallet === null) {
        await walletRepo.create(ledgerId, result.input)
      } else {
        // 帶清單讀到的版本，讓樂觀鎖真的起作用（§6.2）。
        await walletRepo.update(wallet.id, result.input, wallet.version)
      }
      onSaved()
    } catch (caught) {
      setServerError(mutationErrorMessage(editing ? '儲存錢包' : '新增錢包', caught))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const footer = (
    <>
      <Button
        label="取消"
        variant="secondary"
        onPress={onCancel}
        disabled={submitting}
        style={styles.flexButton}
      />
      <Button
        label="儲存"
        onPress={() => {
          void runSubmit()
        }}
        loading={submitting}
        style={styles.flexButton}
      />
    </>
  )

  return (
    <SheetModal
      title={editing ? '編輯錢包' : '新增錢包'}
      subtitle="餘額由「期初餘額 + 所有交易」自動計算，不能直接填目前餘額。"
      onClose={onCancel}
      busy={submitting}
      footer={footer}
    >
      {serverError === null ? null : (
        <View style={styles.serverError}>
          <Text style={styles.serverErrorText}>{serverError}</Text>
        </View>
      )}

      <TextField
        label="名稱（必填）"
        value={draft.name}
        onChangeText={(value) => updateField('name', value)}
        placeholder="例：現金、匯豐儲蓄、信用卡"
        maxLength={20}
        error={errors.name ?? null}
      />

      <View style={styles.group}>
        <Text style={styles.fieldLabel}>類型</Text>
        <ChoiceChips
          options={walletTypeOptions()}
          value={draft.type}
          onChange={handleTypeChange}
          disabled={submitting}
        />
        <Text style={styles.hint}>
          信用卡欠款會是負餘額；「應收／應付」用來記人爭你錢、你爭人錢（§7.4）。
        </Text>
      </View>

      <SelectField
        label="幣別"
        value={draft.currency}
        options={currencyOptions()}
        onSelect={(value) => {
          if (value !== null) updateField('currency', value)
        }}
        hint="每個錢包各自一種幣別；本地帳本不做跨幣別換算（M3 才有匯率）。"
        disabled={submitting}
      />

      <TextField
        label="期初餘額（必填，可填負數）"
        value={draft.openingBalance}
        onChangeText={(value) => updateField('openingBalance', value)}
        placeholder="0"
        keyboardType="numbers-and-punctuation"
        error={errors.openingBalance ?? null}
        hint="期初餘額是建立錢包當下的金額；目前餘額由它加上所有交易自動算出。"
      />

      {editing && wallet !== null && wallet.archived ? (
        <Text style={styles.hint}>這個錢包已歸檔：不會出現在新交易的錢包選單，但歷史交易與餘額仍保留。</Text>
      ) : null}


    </SheetModal>
  )
}

const styles = StyleSheet.create({
  flexButton: { flex: 1 },
  group: { gap: spacing.sm },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  hint: { ...text.caption },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
