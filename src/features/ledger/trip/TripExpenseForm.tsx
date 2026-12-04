import { useRef, useState } from 'react'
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

import type {
  Category,
  Transaction,
  TransactionDraft,
  Trip,
  Wallet,
} from '../../../data/repos/types'
import { currencyOptions, isSupportedCurrency } from '../../../lib/currency'
import { computeSplit } from '../../../lib/report/attribution'
import type { Attribution } from '../../../lib/report/attribution'
import { formatMinor, parseToMinor } from '../../../lib/money'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './Chips'
import type { TripChipOption } from './Chips'
import { OptionField } from './OptionField'
import { formatRate, todayDateKey } from './format'
import { convertToBaseMinor } from './math'
import type { ExpenseFormErrors } from './validation'
import {
  categoryOptions,
  defaultRateText,
  parseFxRate,
  parsePercentRatio,
  validateExpenseForm,
  walletOptions,
} from './validation'

/**
 * 新增／編輯支出表單（PROJECT.md §4.2.3「旅行記帳」、§4.2.4 匯率、§4.2.5 分攤）。
 *
 * 重點：
 * - 新增時付款人一定是「我」：資料層的 insert 政策要求 payer_user_id = auth.uid()，
 *   所以錢包只列自己的；對方用自己的手機記自己付的帳。
 * - 編輯時（transaction 非 null）：以既有交易預填。`TransactionDraft` 不含付款人，
 *   所以編輯不會改變誰付；錢包只列「原本付款人」在該旅行帳本的錢包。
 * - 匯率：固定模式預設帶旅行匯率，可逐筆覆寫；即時模式 API 未接，手動輸入。
 *   無論哪種模式，寫進交易後就不再變（§4.2.4 歷史不可變）。
 * - 分攤：只算我（self）／算兩人（shared）；算兩人時可改我方百分比，
 *   尾數歸付款人（§4.2.5-3），右側即時預覽兩人的金額。
 * - 刪除只由呼叫方處理（softDelete + Alert）；表單只負責顯示按鈕與刪除中狀態。
 */

const CURRENCY_OPTIONS = currencyOptions()

const ATTRIBUTION_OPTIONS: readonly TripChipOption<Attribution>[] = [
  { label: '算兩人', value: 'shared' },
  { label: '只算我', value: 'self' },
]

interface SplitPreset {
  readonly label: string
  readonly value: string
}

/** 常見比例；仍可直接輸入任意 0–100 的百分比。 */
const SPLIT_PRESETS: readonly SplitPreset[] = [
  { label: '50 / 50', value: '50' },
  { label: '我 7 / 對方 3', value: '70' },
  { label: '我 3 / 對方 7', value: '30' },
]

const EMPTY_ERRORS: ExpenseFormErrors = {}

interface TripExpenseFormProps {
  readonly trip: Trip
  readonly viewerUserId: string
  /** 新增時是自己的旅程錢包；編輯時是「原付款人」在該旅行帳本的錢包 */
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
  /** null 或省略＝新增；有值＝編輯這筆既有支出 */
  readonly transaction?: Transaction | null
  readonly submitting: boolean
  readonly deleting?: boolean
  readonly serverError: string | null
  readonly onCancel: () => void
  /** 編輯模式才提供；由呼叫方顯示 Alert 並執行 softDelete */
  readonly onRequestDelete?: () => void
  readonly onSubmit: (draft: TransactionDraft) => Promise<void>
}

/** split_ratio（0–1）→ 表單用的百分比文字，例如 0.6 → "60"。 */
function splitPercentText(splitRatio: number): string {
  return String(Math.round(splitRatio * 10000) / 100)
}

export function TripExpenseForm({
  trip,
  viewerUserId,
  wallets,
  categories,
  transaction = null,
  submitting,
  deleting = false,
  serverError,
  onCancel,
  onRequestDelete,
  onSubmit,
}: TripExpenseFormProps) {
  const editing = transaction !== null
  const initialCategoryId = transaction?.categoryId ?? null
  /** 新增時付款人一定是自己；編輯對方付的帳時，分攤文案要改寫成「付款人」。 */
  const payerIsViewer = transaction === null || transaction.payerUserId === viewerUserId
  const payerLabel = payerIsViewer ? '我' : '付款人'
  const attributionItems: readonly TripChipOption<Attribution>[] = payerIsViewer
    ? ATTRIBUTION_OPTIONS
    : [
        { label: '算兩人', value: 'shared' },
        { label: '只算付款人', value: 'self' },
      ]

  const [amount, setAmount] = useState(() =>
    transaction === null ? '' : formatMinor(transaction.amountMinor, transaction.currency),
  )
  const [currency, setCurrency] = useState(
    () => transaction?.currency ?? trip.settlementCurrency,
  )
  const [fxRate, setFxRate] = useState(() => {
    if (transaction === null) {
      return defaultRateText(
        trip.settlementCurrency,
        trip.settlementCurrency,
        trip.fxMode,
        trip.fixedFxRate,
      )
    }
    if (transaction.currency === trip.settlementCurrency) return '1'
    return formatRate(transaction.fxRate)
  })
  const [occurredOn, setOccurredOn] = useState(
    () => transaction?.occurredOn ?? todayDateKey(),
  )
  const [categoryId, setCategoryId] = useState(() =>
    initialCategoryId !== null &&
    categories.some(
      (category) => category.id === initialCategoryId && category.kind === 'expense',
    )
      ? initialCategoryId
      : '',
  )
  const [walletId, setWalletId] = useState(() =>
    transaction === null ? (wallets[0]?.id ?? '') : transaction.walletId,
  )
  const [note, setNote] = useState(() => transaction?.note ?? '')
  const [attribution, setAttribution] = useState<Attribution>(
    () => transaction?.attribution ?? 'shared',
  )
  const [splitPercent, setSplitPercent] = useState(() =>
    transaction === null ? '50' : splitPercentText(transaction.splitRatio),
  )
  const [errors, setErrors] = useState<ExpenseFormErrors>(EMPTY_ERRORS)
  /** 防止連點造成重複建立（父層的 submitting 是非同步更新的）。 */
  const submitLock = useRef(false)

  const currencyItems = CURRENCY_OPTIONS
  const categoryItems = categoryOptions(categories)
  const walletItems = walletOptions(wallets)

  function clearErrors(fields: readonly (keyof ExpenseFormErrors)[]) {
    setErrors((previous) => {
      let changed = false
      const next: ExpenseFormErrors = { ...previous }
      for (const field of fields) {
        if (next[field] !== undefined) {
          delete next[field]
          changed = true
        }
      }
      return changed ? next : previous
    })
  }

  function handleCurrencyChange(next: string) {
    setCurrency(next)
    setFxRate(defaultRateText(next, trip.settlementCurrency, trip.fxMode, trip.fixedFxRate))
    // 幣別換了，小數位規則也變了，先清掉金額與匯率的舊錯誤。
    clearErrors(['currency', 'fxRate', 'amount'])
  }

  // ---- 即時預覽（只用於顯示；真正的寫入值由 validateExpenseForm 再算一次） ----
  const parsedAmountMinor = isSupportedCurrency(currency)
    ? parseToMinor(amount, currency)
    : null
  const parsedFxRate =
    currency === trip.settlementCurrency ? 1 : parseFxRate(fxRate)
  const previewBaseMinor =
    parsedAmountMinor !== null && parsedAmountMinor > 0 && parsedFxRate !== null
      ? convertToBaseMinor(parsedAmountMinor, currency, parsedFxRate, trip.settlementCurrency)
      : null

  const parsedSplitRatio =
    attribution === 'shared' ? parsePercentRatio(splitPercent) : null
  const splitPreview =
    attribution === 'shared' &&
    previewBaseMinor !== null &&
    previewBaseMinor > 0 &&
    parsedSplitRatio !== null
      ? computeSplit(previewBaseMinor, parsedSplitRatio)
      : null

  const isForeignCurrency = currency !== trip.settlementCurrency

  async function handleSubmit(): Promise<void> {
    if (submitting || deleting || submitLock.current) return

    const result = validateExpenseForm(
      {
        amount,
        currency,
        fxRate,
        occurredOn,
        categoryId,
        walletId,
        note,
        attribution,
        splitPercent,
      },
      {
        settlementCurrency: trip.settlementCurrency,
        wallets,
        viewerUserId,
        // 編輯時付款人不可改，錢包必須屬於原本的付款人。
        walletOwnerUserId: transaction?.payerUserId ?? viewerUserId,
      },
    )

    if (!result.ok) {
      setErrors(result.errors)
      return
    }

    setErrors(EMPTY_ERRORS)
    submitLock.current = true
    try {
      await onSubmit(result.value)
    } finally {
      submitLock.current = false
    }
  }

  function handleCancel() {
    if (submitting || deleting) return
    onCancel()
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={handleCancel}>
      <View style={styles.modalRoot}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={editing ? '關閉編輯支出表單' : '關閉新增支出表單'}
          onPress={handleCancel}
        />
        <KeyboardAvoidingView
          style={styles.sheet}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.header}>
            <View style={styles.grabber} />
            <Text style={styles.title}>{editing ? '編輯支出' : '新增支出'}</Text>
            <Text style={styles.subtitle}>
              {editing
                ? `修改「${trip.name}」的這筆支出；儲存後統計與結算會重新計算。`
                : `記在「${trip.name}」的旅行帳本。付款人是你；對方付的帳由對方自己記。`}
            </Text>
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {serverError !== null ? (
              <View style={styles.serverError}>
                <Text style={styles.serverErrorText}>{serverError}</Text>
              </View>
            ) : null}

            {editing && transaction !== null && transaction.payerUserId !== viewerUserId ? (
              <Text style={styles.hint}>
                這筆是對方付的；編輯不會改變付款人，錢包也只列出對方在這次旅行的錢包。
              </Text>
            ) : null}

            <View style={styles.row}>
              <View style={styles.amountColumn}>
                <TextField
                  label={`金額（${currency}）`}
                  value={amount}
                  onChangeText={(value) => {
                    setAmount(value)
                    clearErrors(['amount'])
                  }}
                  placeholder="0.00"
                  keyboardType="decimal-pad"
                  error={errors.amount ?? null}
                />
              </View>
              <View style={styles.currencyColumn}>
                <OptionField
                  label="幣別"
                  value={currency}
                  options={currencyItems}
                  onChange={handleCurrencyChange}
                  error={errors.currency ?? null}
                />
              </View>
            </View>

            {isForeignCurrency ? (
              <TextField
                label={`匯率（1 ${currency} = ? ${trip.settlementCurrency}）`}
                value={fxRate}
                onChangeText={(value) => {
                  setFxRate(value)
                  clearErrors(['fxRate'])
                }}
                placeholder="例：0.0523"
                keyboardType="decimal-pad"
                error={errors.fxRate ?? null}
                hint={
                  trip.fxMode === 'fixed'
                    ? `固定模式：預設帶旅行匯率（${
                        trip.fixedFxRate !== null ? formatRate(trip.fixedFxRate) : '未設定'
                      }），可逐筆覆寫。`
                    : '即時模式：匯率 API 尚未接入，請手動輸入當下匯率。'
                }
              />
            ) : (
              <Text style={styles.hint}>同結算幣別，匯率固定為 1。</Text>
            )}

            {previewBaseMinor !== null && isForeignCurrency ? (
              <View style={styles.previewCard}>
                <Text style={styles.previewLabel}>折算成結算幣別</Text>
                <Text style={styles.previewAmount}>
                  {formatMinor(previewBaseMinor, trip.settlementCurrency)}
                </Text>
                <Text style={styles.previewHint}>
                  以你輸入的匯率換算；寫入後匯率固定，日後變動不影響這筆（§4.2.4）。
                </Text>
              </View>
            ) : null}

            <DateTimeField
              label="支出日期（必填）"
              mode="date"
              value={occurredOn}
              onChange={(value) => {
                setOccurredOn(value)
                clearErrors(['occurredOn'])
              }}
              error={errors.occurredOn ?? null}
            />

            <OptionField
              label="分類"
              value={categoryId}
              options={categoryItems}
              onChange={(value) => {
                setCategoryId(value)
                clearErrors(['categoryId'])
              }}
              hint="可以不選；分類佔比會把未選的歸在「未分類」。"
            />

            <OptionField
              label="付款人錢包（必填）"
              value={walletId}
              options={walletItems}
              onChange={(value) => {
                setWalletId(value)
                clearErrors(['walletId'])
              }}
              error={errors.walletId ?? null}
              hint={
                wallets.length === 0
                  ? editing
                    ? '這趟旅行找不到這筆支出付款人的錢包，暫時無法儲存。'
                    : '這趟旅行還沒有你的錢包。請先建立旅程錢包（現金／銀行等）再記支出。'
                  : editing
                    ? '只列出原本付款人在這次旅行的錢包；付款人不會因為編輯而改變。'
                    : '只列出你自己的旅程錢包；對方錢包的金額不會顯示。'
              }
              placeholder={wallets.length === 0 ? '沒有可用錢包' : '請選擇'}
            />

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>分攤</Text>
              <ChoiceChips
                options={attributionItems}
                value={attribution}
                onChange={(value) => {
                  setAttribution(value)
                  clearErrors(['attribution', 'splitPercent'])
                }}
                disabled={submitting}
                accessibilityLabel="分攤方式"
              />

              {attribution === 'shared' ? (
                <View style={styles.subGroup}>
                  <Text style={styles.fieldLabel}>{payerLabel}承擔比例（%）</Text>
                  <View style={styles.presetRow}>
                    {SPLIT_PRESETS.map((preset) => {
                      const selected = splitPercent === preset.value
                      return (
                        <Pressable
                          key={preset.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          disabled={submitting}
                          onPress={() => {
                            setSplitPercent(preset.value)
                            clearErrors(['splitPercent'])
                          }}
                          style={[styles.preset, selected ? styles.presetSelected : null]}
                        >
                          <Text
                            style={[
                              styles.presetText,
                              selected ? styles.presetTextSelected : null,
                            ]}
                          >
                            {preset.label}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>

                  <TextField
                    label="自訂比例"
                    value={splitPercent}
                    onChangeText={(value) => {
                      setSplitPercent(value)
                      clearErrors(['splitPercent'])
                    }}
                    placeholder="50"
                    keyboardType="decimal-pad"
                    error={errors.splitPercent ?? null}
                    hint="合計為 100；尾數歸付款人，兩人合計一定等於原金額。"
                  />

                  {splitPreview !== null ? (
                    <View style={styles.splitPreview}>
                      <Text style={styles.splitPreviewText}>
                        {payerLabel} {formatMinor(splitPreview.payer, trip.settlementCurrency)}
                        {'　'}對方 {formatMinor(splitPreview.other, trip.settlementCurrency)}
                      </Text>
                      <Text style={styles.previewHint}>
                        尾數歸付款人{payerIsViewer ? '（你）' : '（對方）'}。
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.hint}>
                  只算{payerLabel}：整筆由{payerLabel}承擔，對方不攤分，但兩人都看得到這筆。
                </Text>
              )}
            </View>

            <TextField
              label="備註"
              value={note}
              onChangeText={setNote}
              placeholder="例：晚餐、車票"
              multiline
              numberOfLines={3}
            />

            {editing && onRequestDelete !== undefined ? (
              <Button
                label="刪除這筆支出"
                variant="danger"
                onPress={onRequestDelete}
                loading={deleting}
                disabled={submitting || deleting}
              />
            ) : null}

            <View style={styles.actions}>
              <Button
                label="取消"
                variant="secondary"
                onPress={handleCancel}
                disabled={submitting || deleting}
                style={styles.actionButton}
              />
              <Button
                label={editing ? '儲存變更' : '儲存支出'}
                onPress={() => {
                  void handleSubmit()
                }}
                loading={submitting}
                disabled={submitting || deleting || wallets.length === 0}
                style={styles.actionButton}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  header: {
    gap: spacing.xs,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    alignItems: 'center',
  },
  grabber: {
    width: 40,
    height: 4,
    marginBottom: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.border,
  },
  title: { ...text.heading },
  subtitle: { ...text.caption, textAlign: 'center' },
  body: { flexGrow: 0, flexShrink: 1 },
  content: { gap: spacing.lg, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  amountColumn: { flex: 2 },
  currencyColumn: { flex: 1 },
  fieldGroup: { gap: spacing.sm },
  subGroup: { gap: spacing.sm, paddingLeft: spacing.md },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  hint: { ...text.caption },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  preset: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  presetSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  presetText: { ...text.caption, color: colors.text },
  presetTextSelected: { color: colors.primary, fontWeight: '700' },
  previewCard: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  previewLabel: { ...text.caption, color: colors.primary, fontWeight: '600' },
  previewAmount: { ...text.title, color: colors.primary },
  previewHint: { ...text.caption },
  splitPreview: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  splitPreviewText: { ...text.body, fontWeight: '600' },
  serverError: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  serverErrorText: { ...text.body, color: colors.danger },
  actions: { flexDirection: 'row', gap: spacing.md, paddingTop: spacing.sm },
  actionButton: { flex: 1 },
})
