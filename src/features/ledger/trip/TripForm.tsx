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

import type { Trip, TripDraft } from '../../../data/repos/types'
import { currencyOptions } from '../../../lib/currency'
import { formatMinor } from '../../../lib/money'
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
import type { FxMode, TripFormErrors } from './validation'
import { validateTripForm } from './validation'

/**
 * 新增／編輯旅行表單（PROJECT.md §4.2.3、§4.2.4）。
 *
 * 建立時一次決定：名稱、地點、起訖日、預算、結算幣別、匯率模式與固定匯率。
 * - 固定匯率（預設）：所有交易先套這個匯率，逐筆仍可覆寫。
 * - 即時匯率：API 尚未接入（§4.2.4【需驗證】），先允許建立，
 *   記帳時由使用者手動輸入當下匯率；歷史匯率寫在每筆交易上，不回改。
 *
 * 編輯時（trip 非 null）：欄位以既有旅行預填，送出後由呼叫方呼叫
 * `tripRepo.update(tripId, draft)`。`endsOn` 可以在編輯時補上：
 * 沒有結束日的旅行原本會一直算「進行中」，補上後由 `dateStatusOf`
 * 依日期自動歸到「已結束」。表單只做驗證與組 draft；寫入是 repo 的事。
 */

const CURRENCY_OPTIONS = currencyOptions()

const FX_MODE_OPTIONS: readonly TripChipOption<FxMode>[] = [
  { label: '固定匯率', value: 'fixed' },
  { label: '即時匯率', value: 'live' },
]

interface TripFormProps {
  /** null 或省略＝新增；有值＝編輯這趟旅行 */
  readonly trip?: Trip | null
  readonly submitting: boolean
  readonly serverError: string | null
  readonly onCancel: () => void
  readonly onSubmit: (draft: TripDraft) => Promise<void>
}

const EMPTY_ERRORS: TripFormErrors = {}

export function TripForm({
  trip = null,
  submitting,
  serverError,
  onCancel,
  onSubmit,
}: TripFormProps) {
  const editing = trip !== null

  const [name, setName] = useState(() => trip?.name ?? '')
  const [destination, setDestination] = useState(() => trip?.destination ?? '')
  const [startsOn, setStartsOn] = useState(() => trip?.startsOn ?? todayDateKey())
  const [endsOn, setEndsOn] = useState(() => trip?.endsOn ?? '')
  const [budget, setBudget] = useState(() =>
    trip !== null && trip.budgetMinor !== null
      ? formatMinor(trip.budgetMinor, trip.settlementCurrency)
      : '',
  )
  const [settlementCurrency, setSettlementCurrency] = useState(
    () => trip?.settlementCurrency ?? 'HKD',
  )
  const [fxMode, setFxMode] = useState<FxMode>(() => trip?.fxMode ?? 'fixed')
  const [fixedFxRate, setFixedFxRate] = useState(() =>
    trip !== null && trip.fixedFxRate !== null ? formatRate(trip.fixedFxRate) : '1',
  )
  const [errors, setErrors] = useState<TripFormErrors>(EMPTY_ERRORS)
  /** 防止連點造成重複建立（父層的 submitting 是非同步更新的）。 */
  const submitLock = useRef(false)

  const endsOnHint =
    trip !== null && trip.endsOn === null
      ? '這趟旅行還沒有結束日，會一直顯示「進行中」；補上後，日期過了就會歸到「已結束」。'
      : '留空＝還沒定'

  function clearErrors(fields: readonly (keyof TripFormErrors)[]) {
    setErrors((previous) => {
      let changed = false
      const next: TripFormErrors = { ...previous }
      for (const field of fields) {
        if (next[field] !== undefined) {
          delete next[field]
          changed = true
        }
      }
      return changed ? next : previous
    })
  }

  async function handleSubmit(): Promise<void> {
    if (submitting || submitLock.current) return

    const result = validateTripForm({
      name,
      destination,
      startsOn,
      endsOn,
      budget,
      settlementCurrency,
      fxMode,
      fixedFxRate,
    })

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
    if (submitting) return
    onCancel()
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={handleCancel}>
      <View style={styles.modalRoot}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={editing ? '關閉編輯旅行表單' : '關閉新增旅行表單'}
          onPress={handleCancel}
        />
        <KeyboardAvoidingView
          style={styles.sheet}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.header}>
            <View style={styles.grabber} />
            <Text style={styles.title}>{editing ? '編輯旅行' : '新增旅行'}</Text>
            <Text style={styles.subtitle}>
              {editing
                ? '修改這趟旅行的名稱、日期、預算與匯率設定；既有支出不會被刪除。'
                : '這趟旅行會建立一本兩人共用的旅行帳本；旅行支出不計入月度收支，但會扣錢包餘額。'}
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

            <TextField
              label="旅行名稱（必填）"
              value={name}
              onChangeText={(value) => {
                setName(value)
                clearErrors(['name'])
              }}
              placeholder="例：東京五日遊"
              maxLength={120}
              error={errors.name ?? null}
            />

            <TextField
              label="地點"
              value={destination}
              onChangeText={setDestination}
              placeholder="例：東京、大阪"
            />

            <View style={styles.row}>
              <View style={styles.half}>
                <DateTimeField
                  label="開始日期（必填）"
                  mode="date"
                  value={startsOn}
                  onChange={(value) => {
                    setStartsOn(value)
                    clearErrors(['startsOn', 'endsOn'])
                  }}
                  error={errors.startsOn ?? null}
                />
              </View>
              <View style={styles.half}>
                <DateTimeField
                  label="結束日期"
                  mode="date"
                  value={endsOn}
                  onChange={(value) => {
                    setEndsOn(value)
                    clearErrors(['endsOn'])
                  }}
                  onClear={() => {
                    setEndsOn('')
                    clearErrors(['endsOn'])
                  }}
                  clearLabel="不設定"
                  hint={endsOnHint}
                  error={errors.endsOn ?? null}
                />
              </View>
            </View>

            <View style={styles.row}>
              <View style={styles.half}>
                <TextField
                  label="預算"
                  value={budget}
                  onChangeText={(value) => {
                    setBudget(value)
                    clearErrors(['budget'])
                  }}
                  placeholder="可留空"
                  keyboardType="decimal-pad"
                  error={errors.budget ?? null}
                  hint={`以 ${settlementCurrency} 計`}
                />
              </View>
              <View style={styles.half}>
                <OptionField
                  label="結算幣別"
                  value={settlementCurrency}
                  options={CURRENCY_OPTIONS}
                  onChange={(value) => {
                    setSettlementCurrency(value)
                    clearErrors(['settlementCurrency', 'budget'])
                  }}
                  hint="旅行的總額與結算都用這個幣別"
                  error={errors.settlementCurrency ?? null}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>匯率模式</Text>
              <ChoiceChips
                options={FX_MODE_OPTIONS}
                value={fxMode}
                onChange={(value) => {
                  setFxMode(value)
                  clearErrors(['fxMode', 'fixedFxRate'])
                }}
                disabled={submitting}
                accessibilityLabel="匯率模式"
              />
              <Text style={styles.hint}>
                {fxMode === 'fixed'
                  ? '固定匯率：建立時設定一個匯率，所有交易先套用它；每筆仍可逐筆覆寫。'
                  : '即時匯率：API 尚未接入，記帳時需手動輸入當下匯率（§4.2.4 的過渡做法）。'}
              </Text>
            </View>

            {fxMode === 'fixed' ? (
              <TextField
                label={`固定匯率（1 外幣 = ? ${settlementCurrency}）`}
                value={fixedFxRate}
                onChangeText={(value) => {
                  setFixedFxRate(value)
                  clearErrors(['fixedFxRate'])
                }}
                placeholder="例：0.0523"
                keyboardType="decimal-pad"
                error={errors.fixedFxRate ?? null}
                hint={`例：1 JPY = 0.0523 ${settlementCurrency}。同幣別交易一律視為 1，不受此值影響。`}
              />
            ) : null}

            <View style={styles.actions}>
              <Button
                label="取消"
                variant="secondary"
                onPress={handleCancel}
                disabled={submitting}
                style={styles.actionButton}
              />
              <Button
                label={editing ? '儲存變更' : '建立旅行'}
                onPress={() => {
                  void handleSubmit()
                }}
                loading={submitting}
                disabled={submitting}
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
    backgroundColor: colors.background,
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
  row: { flexDirection: 'row', gap: spacing.md },
  half: { flex: 1 },
  fieldGroup: { gap: spacing.sm },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  hint: { ...text.caption },
  serverError: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  serverErrorText: { ...text.body, color: colors.danger },
  actions: { flexDirection: 'row', gap: spacing.md, paddingTop: spacing.sm },
  actionButton: { flex: 1 },
})
