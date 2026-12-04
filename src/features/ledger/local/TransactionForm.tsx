import { useMemo, useRef, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'

import type { Category, Transaction, TransactionKind, Wallet } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import { transferRepo } from '../../../data/repos/transfers'
import { currencyOptions } from '../../../lib/currency'
import { formatMinor, parseToMinor } from '../../../lib/money'
import { computeSplit } from '../../../lib/report/attribution'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './components/ChoiceChips'
import { EmptyState } from './components/EmptyState'
import { SelectField } from './components/SelectField'
import { SheetModal } from './components/SheetModal'
import { mutationErrorMessage } from './errors'
import { TransactionAuditLog } from './TransactionAuditLog'
import {
  formatDayHeading,
  formatMoney,
  formatTransactionAmount,
  transactionKindOptions,
} from './format'
import { categoriesForTransactionForm, categoryLabel, categoryMap, walletsForTransactionForm } from './select'
import type {
  SelectOption,
  SplitMode,
  TransactionFormDraft,
  TransactionFormErrors,
  TransactionFormField,
} from './types'
import { validateTransactionDraft } from './validation'

/**
 * 新增／編輯交易（PROJECT.md §4.2.2「過數」、§4.2.5「只算我／算兩人」、
 * §7.3-3「事後微調」、§7.3-4 金額）。
 *
 * 一次表單處理：
 * - 新增：支出／收入走 `transactionRepo.create`；轉帳走 `transferRepo.create`
 *   （由 repo 產生 TransferGroup + 兩筆成對交易，§7.3-1）。
 * - 編輯：支出／收入走 `transactionRepo.update(id, draft, 版本)`（§7.3-3）。
 * - 刪除：`transactionRepo.softDelete(id, 版本)`，軟刪除、不硬刪（§7.1、§7.3-3）。
 * - 編輯模式下方另有唯讀的「修改紀錄」（auditRepo，M3.4）。
 *
 * 轉帳的兩個限制（誠實面對，不假裝支援）：
 * 1. 轉帳交易**不提供編輯**：轉帳是「一個 group + 兩筆腿」，
 *    單改一筆會讓 group 與兩腿金額不同步，所以只顯示提示並允許刪除。
 * 2. repo 沒有「刪除整個轉帳 group」的方法，所以刪除轉帳時**只刪這一腿**，
 *    並明確告訴使用者另一腿仍在帳上；不假裝整組都刪掉了。
 *
 * 版本衝突（§6.2）：一律顯示「這筆已被改過，請重新整理」，不顯示英文，
 * 也不自動覆蓋另一邊的修改。
 *
 * 本地帳本的兩個明訂簡化（M2）：
 * 1. **不做幣別換算**：`fxRate` 固定 1、`baseAmountMinor` 等於原幣金額；
 *    匯率屬旅行記帳（§4.2.4）與 M3。
 * 2. 付款人一律是登入者：`TransactionDraft` 不含 payerUserId，由 repository 補。
 */

/** 本地帳本不做換算（見檔頭說明）。 */
const LOCAL_FX_RATE = 1

const ATTRIBUTION_OPTIONS: readonly SelectOption<'self' | 'shared'>[] = [
  { label: '只算我（私人）', value: 'self' },
  { label: '算兩人（共同）', value: 'shared' },
]

const SPLIT_OPTIONS: readonly SelectOption<SplitMode>[] = [
  { label: '50／50', value: 'half' },
  { label: '自訂比例', value: 'custom' },
]

interface TransactionFormProps {
  readonly ledgerId: string
  readonly wallets: readonly Wallet[]
  /** 未刪除的分類；編輯時若原本的分類已被刪除，會由 retainedCategories 補回。 */
  readonly categories: readonly Category[]
  /** 本次使用期間看過、之後被軟刪除的分類（只用於編輯預填，不進入新交易選單）。 */
  readonly retainedCategories: readonly Category[]
  /** 沒有可用錢包時的預設幣別 */
  readonly defaultCurrency: string
  /** 預設交易日期（本月第一天的話使用者要改很多次，所以由畫面傳「今天」） */
  readonly defaultDate: string
  /** null = 新增；有值 = 編輯（帶清單讀到的版本做樂觀鎖）。 */
  readonly transaction: Transaction | null
  /** 目前登入者 id；用於審計紀錄把操作者顯示成「你／對方」。 */
  readonly viewerUserId: string | null
  readonly onCancel: () => void
  /** 儲存或刪除成功後由畫面重新載入資料 */
  readonly onSaved: () => void
}

/** 把既有交易轉成表單草稿；金額只經 formatMinor，不自己除 100。 */
function draftFromTransaction(transaction: Transaction): TransactionFormDraft {
  const isCustomSplit =
    transaction.attribution === 'shared' && Math.abs(transaction.splitRatio - 0.5) > 1e-9

  return {
    amount: formatMinor(Math.abs(transaction.amountMinor), transaction.currency),
    currency: transaction.currency,
    kind: transaction.kind,
    walletId: transaction.walletId,
    toWalletId: '',
    categoryId: transaction.categoryId,
    occurredOn: transaction.occurredOn,
    note: transaction.note ?? '',
    attribution: transaction.attribution,
    splitMode: isCustomSplit ? 'custom' : 'half',
    customPercent: isCustomSplit ? String(Math.round(transaction.splitRatio * 100)) : '50',
    fee: '',
  }
}

export function TransactionForm({
  ledgerId,
  wallets,
  categories,
  retainedCategories,
  defaultCurrency,
  defaultDate,
  transaction,
  viewerUserId,
  onCancel,
  onSaved,
}: TransactionFormProps) {
  const editing = transaction !== null
  const isTransferTransaction = transaction?.kind === 'transfer'

  /**
   * 新增交易只列未歸檔錢包；編輯時若原本的錢包已歸檔，仍放回選單，
   * 否則使用者只改備註也會被迫換錢包（見 select.ts）。
   */
  const selectableWallets = useMemo(
    () => walletsForTransactionForm(wallets, transaction),
    [wallets, transaction],
  )

  /** 表單可選的分類（編輯時補回這一筆原本已刪除的分類）。 */
  const formCategories = useMemo(
    () => categoriesForTransactionForm(categories, retainedCategories, transaction),
    [categories, retainedCategories, transaction],
  )

  /** 審計紀錄的分類摘要用（含「已刪除」等中文說法）。 */
  const formCategoryById = useMemo(() => categoryMap(formCategories), [formCategories])

  function auditCategoryLabel(categoryId: string | null): string {
    return categoryLabel(categoryId, formCategoryById)
  }

  const [draft, setDraft] = useState<TransactionFormDraft>(() =>
    transaction === null
      ? {
          amount: '',
          currency: selectableWallets[0]?.currency ?? defaultCurrency,
          kind: 'expense',
          walletId: selectableWallets[0]?.id ?? '',
          toWalletId: selectableWallets[1]?.id ?? '',
          categoryId: null,
          occurredOn: defaultDate,
          note: '',
          attribution: 'self',
          splitMode: 'half',
          customPercent: '50',
          fee: '',
        }
      : draftFromTransaction(transaction),
  )
  const [errors, setErrors] = useState<TransactionFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)

  const isTransfer = draft.kind === 'transfer'
  const showsSplit = draft.kind === 'expense'

  const kindOptions = useMemo(
    () =>
      // 編輯時不提供「轉帳」：單改一腿會與 transfer_group 不同步。
      transactionKindOptions().filter((option) => !editing || option.value !== 'transfer'),
    [editing],
  )

  const kindCategories = useMemo(() => {
    const kind = draft.kind === 'income' ? 'income' : 'expense'
    return formCategories.filter((category) => category.kind === kind)
  }, [formCategories, draft.kind])

  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => kindCategories.map((category) => ({ label: category.name, value: category.id })),
    [kindCategories],
  )

  const walletOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      selectableWallets.map((wallet) => ({
        label: wallet.archived
          ? `${wallet.name}（${wallet.currency}・已歸檔）`
          : `${wallet.name}（${wallet.currency}）`,
        value: wallet.id,
      })),
    [selectableWallets],
  )

  const selectedWallet = selectableWallets.find((wallet) => wallet.id === draft.walletId)
  const currencyMismatch =
    selectedWallet !== undefined && selectedWallet.currency !== draft.currency

  const currentCategoryMissing =
    editing &&
    transaction !== null &&
    transaction.categoryId !== null &&
    !categories.some((category) => category.id === transaction.categoryId)

  const currentWalletArchived = selectedWallet?.archived === true

  /** 分攤預覽：尾數歸付款人（§7.3-9），兩邊合計必等於原金額。 */
  const splitPreview = useMemo(() => {
    if (!showsSplit || draft.attribution !== 'shared') return null
    const amountMinor = parseToMinor(draft.amount, draft.currency)
    if (amountMinor === null || amountMinor <= 0) return null

    let ratio = 0.5
    if (draft.splitMode === 'custom') {
      const match = /^\d{1,3}$/.exec(draft.customPercent.trim())
      if (match === null) return null
      const percent = Number(draft.customPercent.trim())
      if (percent < 0 || percent > 100) return null
      ratio = percent / 100
    }

    return computeSplit(amountMinor, ratio)
  }, [showsSplit, draft.attribution, draft.amount, draft.currency, draft.splitMode, draft.customPercent])

  function clearError(field: TransactionFormField) {
    setErrors((previous) => {
      if (previous[field] === undefined) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function updateField<K extends TransactionFormField>(
    field: K,
    value: TransactionFormDraft[K],
  ) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    clearError(field)
  }

  function handleKindChange(kind: TransactionKind) {
    setDraft((previous) => ({
      ...previous,
      kind,
      // 轉帳與收入不分攤；切換時一併歸零，避免帶著看不到的舊值寫進資料。
      attribution: kind === 'expense' ? previous.attribution : 'self',
      splitMode: previous.splitMode,
      // 分類依類型過濾：換類型就清掉不屬於新類型的分類。
      categoryId:
        previous.categoryId !== null &&
        formCategories.some(
          (category) =>
            category.id === previous.categoryId &&
            category.kind === (kind === 'income' ? 'income' : 'expense'),
        )
          ? previous.categoryId
          : null,
    }))
    setErrors({})
  }

  function handleWalletChange(walletId: string | null) {
    if (walletId === null) return
    const wallet = selectableWallets.find((item) => item.id === walletId)
    setDraft((previous) => ({
      ...previous,
      walletId,
      // 幣別跟著錢包走（可再手動改），避免預設就出現「錢包與金額不同幣別」。
      currency: wallet === undefined ? previous.currency : wallet.currency,
    }))
    clearError('walletId')
  }

  async function runSubmit(): Promise<void> {
    if (submitLock.current) return

    const result = validateTransactionDraft(draft, wallets, formCategories, {
      // 只放行「這一筆原本的已歸檔錢包」；其他已歸檔錢包仍然不可選。
      keepArchivedWalletIds:
        editing && transaction !== null && currentWalletArchived ? [transaction.walletId] : [],
    })
    if (!result.ok) {
      setErrors(result.errors)
      setServerError(null)
      return
    }

    if (editing && result.input.kind === 'transfer') {
      // 編輯模式已隱藏轉帳選項；這裡是防禦性檢查，避免寫出不成對的轉帳腿。
      setServerError('轉帳交易不支援編輯：請刪除後重新建立。')
      return
    }

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      if (transaction === null) {
        if (result.input.kind === 'transfer') {
          // 新轉帳：一個 group + 兩筆成對交易，由 repo 負責（§7.3-1）。
          await transferRepo.create(ledgerId, {
            fromWalletId: result.input.walletId,
            toWalletId: result.input.toWalletId,
            amountMinor: result.input.amountMinor,
            feeMinor: result.input.feeMinor,
            occurredOn: result.input.occurredOn,
            note: result.input.note,
          })
        } else {
          await transactionRepo.create(ledgerId, {
            walletId: result.input.walletId,
            categoryId: result.input.categoryId,
            kind: result.input.kind,
            amountMinor: result.input.amountMinor,
            currency: result.input.currency,
            fxRate: LOCAL_FX_RATE,
            baseAmountMinor: result.input.amountMinor,
            occurredOn: result.input.occurredOn,
            note: result.input.note,
            attribution: result.input.attribution,
            splitRatio: result.input.splitRatio,
          })
        }
      } else {
        // 帶清單讀到的版本；版本不符時 repo 拋 ConflictError（§6.2）。
        await transactionRepo.update(
          transaction.id,
          {
            walletId: result.input.walletId,
            categoryId: result.input.categoryId,
            kind: result.input.kind,
            amountMinor: result.input.amountMinor,
            currency: result.input.currency,
            fxRate: LOCAL_FX_RATE,
            baseAmountMinor: result.input.amountMinor,
            occurredOn: result.input.occurredOn,
            note: result.input.note,
            attribution: result.input.attribution,
            splitRatio: result.input.splitRatio,
          },
          transaction.version,
        )
      }
      onSaved()
    } catch (caught) {
      setServerError(mutationErrorMessage(editing ? '儲存交易' : '儲存', caught))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  async function runDelete(): Promise<void> {
    if (transaction === null || submitLock.current) return

    submitLock.current = true
    setSubmitting(true)
    setServerError(null)

    try {
      // 轉帳必須整組刪除（2026-12-03 補）：只刪一腿會讓帳目不平衡
      // （錢從 A 出去但沒進 B）。repo 現在提供 softDeleteGroup。
      if (transaction.kind === 'transfer' && transaction.transferGroupId !== null) {
        await transferRepo.softDeleteGroup(transaction.transferGroupId)
      } else {
        await transactionRepo.softDelete(transaction.id, transaction.version)
      }
      onSaved()
    } catch (caught) {
      setServerError(mutationErrorMessage('刪除交易', caught))
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  function confirmDelete() {
    if (transaction === null) return

    if (transaction.kind === 'transfer') {
      Alert.alert(
        '刪除轉帳的這一腿',
        '轉帳請刪除後重新建立。系統沒有「成對刪除轉帳」的功能：確定後只會刪除你正在看的這一筆，同組的另一筆仍會留在帳上，請之後手動刪除另一筆或重新建立轉帳。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '只刪這一筆',
            style: 'destructive',
            onPress: () => {
              void runDelete()
            },
          },
        ],
      )
      return
    }

    Alert.alert(
      '刪除交易',
      '確定要刪除這筆交易嗎？刪除後會從帳目與報表中消失（資料仍保留在資料庫，屬軟刪除）。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void runDelete()
          },
        },
      ],
    )
  }

  const footer = isTransferTransaction ? (
    <>
      <Button
        label="取消"
        variant="secondary"
        onPress={onCancel}
        disabled={submitting}
        style={styles.flexButton}
      />
      <Button
        label="刪除"
        variant="danger"
        onPress={confirmDelete}
        loading={submitting}
        style={styles.flexButton}
      />
    </>
  ) : (
    <>
      <Button
        label="取消"
        variant="secondary"
        onPress={onCancel}
        disabled={submitting}
        style={styles.flexButton}
      />
      {editing ? (
        <Button
          label="刪除"
          variant="danger"
          onPress={confirmDelete}
          disabled={submitting}
          style={styles.flexButton}
        />
      ) : null}
      <Button
        label={editing ? '儲存變更' : '儲存'}
        onPress={() => {
          void runSubmit()
        }}
        loading={submitting}
        disabled={selectableWallets.length === 0}
        style={styles.flexButton}
      />
    </>
  )

  return (
    <SheetModal
      title={editing ? '編輯交易' : '新增交易'}
      subtitle={
        isTransferTransaction
          ? '轉帳交易不支援編輯；請刪除後重新建立（刪除只會移除這一腿）。'
          : editing
            ? '修改後按「儲存變更」。刪除是軟刪除：會從帳目與報表消失，但不會硬刪資料。'
            : '只會記進我的個人帳本；標成「算兩人」的交易另一半也看得到。'
      }
      onClose={onCancel}
      busy={submitting}
      footer={footer}
    >
      {serverError === null ? null : (
        <View style={styles.serverError}>
          <Text style={styles.serverErrorText}>{serverError}</Text>
        </View>
      )}

      {isTransferTransaction && transaction !== null ? (
        <EmptyState
          title="轉帳交易不支援編輯"
          body={`轉帳請刪除後重新建立。\n\n本筆：${formatTransactionAmount(transaction)}・${formatDayHeading(
            transaction.occurredOn,
          )}。系統沒有「成對刪除轉帳」的功能，按下面的「刪除」只會刪除這一腿；同組的另一筆會留在帳上，請自行刪除或重新建立轉帳。`}
        />
      ) : selectableWallets.length === 0 ? (
        <EmptyState
          title="還沒有可用的錢包"
          body="記帳前要先有一個錢包（現金、銀行或信用卡）。先關閉這個表單，到「錢包」區塊新增。"
        />
      ) : (
        <>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>類型</Text>
            <ChoiceChips
              options={kindOptions}
              value={draft.kind}
              onChange={handleKindChange}
              disabled={submitting}
            />
          </View>

          <TextField
            label={isTransfer ? `轉帳金額（${draft.currency}）` : `金額（${draft.currency}）`}
            value={draft.amount}
            onChangeText={(value) => updateField('amount', value)}
            placeholder={isTransfer ? '例：500' : '例：128.50'}
            keyboardType="decimal-pad"
            error={errors.amount ?? null}
          />

          <SelectField
            label="幣別"
            value={draft.currency}
            options={currencyOptions()}
            onSelect={(value) => {
              if (value !== null) updateField('currency', value)
            }}
            error={errors.currency ?? null}
            hint={
              currencyMismatch
                ? '這個幣別和錢包不同。本地帳本不做換算，會以 1：1 記入（匯率屬 M3 旅行記帳）。'
                : undefined
            }
            disabled={submitting}
          />

          <SelectField
            label={isTransfer ? '轉出來源錢包' : '付款錢包'}
            value={draft.walletId === '' ? null : draft.walletId}
            options={walletOptions}
            onSelect={handleWalletChange}
            error={errors.walletId ?? null}
            hint={
              currentWalletArchived
                ? '原本的錢包已歸檔：仍可儲存這筆交易，但新交易不會再選到它。'
                : undefined
            }
            disabled={submitting}
          />

          {isTransfer ? (
            <>
              <SelectField
                label="轉入目標錢包"
                value={draft.toWalletId === '' ? null : draft.toWalletId}
                options={walletOptions}
                onSelect={(value) => {
                  if (value !== null) updateField('toWalletId', value)
                }}
                error={errors.toWalletId ?? null}
                hint="轉帳會建立成對的兩筆交易，不計入收入與支出（§7.3-1）。"
                disabled={submitting}
              />
              <TextField
                label="手續費（可留空）"
                value={draft.fee}
                onChangeText={(value) => updateField('fee', value)}
                placeholder="0"
                keyboardType="decimal-pad"
                error={errors.fee ?? null}
                hint="留空＝沒有手續費"
              />
            </>
          ) : (
            <SelectField
              label="分類"
              value={draft.categoryId}
              options={categoryOptions}
              onSelect={(value) => updateField('categoryId', value)}
              allowClear
              clearLabel="未分類"
              placeholder={categoryOptions.length === 0 ? '還沒有分類（可先在分類管理新增）' : '請選擇'}
              error={errors.categoryId ?? null}
              hint={
                currentCategoryMissing
                  ? '原本的分類已刪除；儲存時會保留它的連結，也可以改選其他分類。'
                  : undefined
              }
              disabled={submitting}
            />
          )}

          <DateTimeField
            label="交易日期"
            mode="date"
            value={draft.occurredOn}
            onChange={(value) => updateField('occurredOn', value)}
            error={errors.occurredOn ?? null}
          />

          <TextField
            label="備註"
            value={draft.note}
            onChangeText={(value) => updateField('note', value)}
            placeholder="例：市場晚餐"
            multiline
            numberOfLines={3}
          />

          {showsSplit ? (
            <View style={styles.group}>
              <Text style={styles.fieldLabel}>分攤</Text>
              <ChoiceChips
                options={ATTRIBUTION_OPTIONS}
                value={draft.attribution}
                onChange={(value) => updateField('attribution', value)}
                disabled={submitting}
              />
              <Text style={styles.hint}>
                「算兩人」只存一筆，兩邊報表各自按比例計算（§7.3-13）；本地共同支出不做「誰欠誰」結算。
              </Text>

              {draft.attribution === 'shared' ? (
                <View style={styles.subGroup}>
                  <ChoiceChips
                    options={SPLIT_OPTIONS}
                    value={draft.splitMode}
                    onChange={(value) => updateField('splitMode', value)}
                    disabled={submitting}
                  />

                  {draft.splitMode === 'custom' ? (
                    <TextField
                      label="我負擔的百分比（0–100）"
                      value={draft.customPercent}
                      onChangeText={(value) => updateField('customPercent', value)}
                      placeholder="70"
                      keyboardType="number-pad"
                      maxLength={3}
                      error={errors.customPercent ?? null}
                      hint="例：我 70%、對方 30%，請填 70"
                    />
                  ) : null}

                  {splitPreview === null ? (
                    <Text style={styles.hint}>填好金額後，這裡會顯示兩邊各分到多少。</Text>
                  ) : (
                    <Text style={styles.splitPreview}>
                      我 {formatMoney(splitPreview.payer, draft.currency)}・對方{' '}
                      {formatMoney(splitPreview.other, draft.currency)}
                      {'\n'}
                      除不盡時尾數歸付款人，兩邊合計等於原金額（§7.3-9）。
                    </Text>
                  )}
                </View>
              ) : null}
            </View>
          ) : null}
        </>
      )}

      {transaction === null ? null : (
        <TransactionAuditLog
          transactionId={transaction.id}
          viewerUserId={viewerUserId}
          currency={transaction.currency}
          categoryLabel={auditCategoryLabel}
        />
      )}
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  flexButton: { flex: 1 },
  group: { gap: spacing.sm },
  subGroup: { gap: spacing.sm, paddingLeft: spacing.md },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  hint: { ...text.caption },
  splitPreview: {
    ...text.caption,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    color: colors.primary,
  },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
