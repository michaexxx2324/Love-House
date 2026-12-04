import type {
  Category,
  TransactionDraft,
  TripDraft,
  Wallet,
} from '../../../data/repos/types'
import { exponentOf, isSupportedCurrency } from '../../../lib/currency'
import type { Minor } from '../../../lib/money'
import { parseToMinor } from '../../../lib/money'
import type { Attribution } from '../../../lib/report/attribution'
import { convertToBaseMinor } from './math'

/**
 * 旅行表單驗證（PROJECT.md §4.2.3、§4.2.4、§4.2.5）。
 *
 * 純函式：不碰 React、不碰 repo，方便單元測試。
 * 所有錯誤訊息都是繁體中文，由表單直接顯示；不靜默四捨五入（金額解析見 lib/money）。
 */

export type FxMode = 'fixed' | 'live'

export type ValidationResult<Value, Errors> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly errors: Errors }

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
/** 匯率：最多 9 位整數、8 位小數（DB numeric(18,8)）。 */
const RATE_PATTERN = /^\d{1,9}(?:\.\d{1,8})?$/
/** 分攤百分比：最多 3 位整數、2 位小數（對應 split_ratio numeric(5,4)）。 */
const PERCENT_PATTERN = /^\d{1,3}(?:\.\d{1,2})?$/

export function isValidDateKey(value: string): boolean {
  return DATE_KEY_PATTERN.test(value)
}

/** 解析匯率輸入；格式錯誤或不是正數回 null（不猜、不四捨五入）。 */
export function parseFxRate(input: string): number | null {
  const text = input.trim()
  if (!RATE_PATTERN.test(text)) return null
  const value = Number(text)
  if (!Number.isFinite(value) || value <= 0) return null
  return value
}

/** 解析分攤百分比（0–100）；回傳 0–1 的比例。 */
export function parsePercentRatio(input: string): number | null {
  const text = input.trim()
  if (!PERCENT_PATTERN.test(text)) return null
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0 || value > 100) return null
  return Math.round(value * 100) / 10000
}

/**
 * 外幣換算的預設匯率文字：同結算幣別一律 1；
 * 固定模式用旅行設定的匯率；即時模式（API 未接）留空讓使用者手動輸入。
 */
export function defaultRateText(
  currency: string,
  settlementCurrency: string,
  fxMode: FxMode,
  fixedFxRate: number | null,
): string {
  if (currency === settlementCurrency) return '1'
  if (fxMode === 'fixed' && fixedFxRate !== null && fixedFxRate > 0) {
    return String(fixedFxRate)
  }
  return ''
}

// ---------------------------------------------------------------------------
// 建立旅行
// ---------------------------------------------------------------------------

export interface TripFormValues {
  readonly name: string
  readonly destination: string
  readonly startsOn: string
  readonly endsOn: string
  readonly budget: string
  readonly settlementCurrency: string
  readonly fxMode: FxMode
  readonly fixedFxRate: string
}

export type TripFormField =
  | 'name'
  | 'startsOn'
  | 'endsOn'
  | 'budget'
  | 'settlementCurrency'
  | 'fxMode'
  | 'fixedFxRate'

export type TripFormErrors = Partial<Record<TripFormField, string>>

export function validateTripForm(
  values: TripFormValues,
): ValidationResult<TripDraft, TripFormErrors> {
  const errors: TripFormErrors = {}

  const name = values.name.trim()
  if (name.length === 0) {
    errors.name = '請輸入旅行名稱'
  } else if (name.length > 120) {
    errors.name = '旅行名稱最多 120 個字'
  }

  const startsOnValid = isValidDateKey(values.startsOn)
  if (!startsOnValid) {
    errors.startsOn = '請選擇開始日期'
  }

  const endsOnText = values.endsOn.trim()
  let endsOn: string | null = null
  if (endsOnText.length > 0) {
    if (!isValidDateKey(endsOnText)) {
      errors.endsOn = '請選擇有效的結束日期'
    } else if (startsOnValid && endsOnText < values.startsOn) {
      errors.endsOn = '結束日期不可早於開始日期'
    } else {
      endsOn = endsOnText
    }
  }

  const currencyValid = isSupportedCurrency(values.settlementCurrency)
  if (!currencyValid) errors.settlementCurrency = '不支援這個結算幣別'

  let budgetMinor: Minor | null = null
  const budgetText = values.budget.trim()
  if (currencyValid && budgetText.length > 0) {
    const parsed = parseToMinor(budgetText, values.settlementCurrency)
    if (parsed === null) {
      errors.budget = `預算格式不正確（${values.settlementCurrency} 最多 ${exponentOf(
        values.settlementCurrency,
      )} 位小數）`
    } else if (parsed <= 0) {
      errors.budget = '預算必須大於 0'
    } else {
      budgetMinor = parsed
    }
  }

  let fixedFxRate: number | null = null
  if (values.fxMode === 'fixed') {
    const rate = parseFxRate(values.fixedFxRate)
    if (rate === null) {
      errors.fixedFxRate = '請輸入大於 0 的匯率（最多 8 位小數）'
    } else {
      fixedFxRate = rate
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      name,
      destination: values.destination.trim().length > 0 ? values.destination.trim() : null,
      startsOn: values.startsOn,
      endsOn,
      budgetMinor,
      fxMode: values.fxMode,
      fixedFxRate,
      settlementCurrency: values.settlementCurrency,
    },
  }
}

// ---------------------------------------------------------------------------
// 新增支出
// ---------------------------------------------------------------------------

export interface ExpenseFormValues {
  readonly amount: string
  readonly currency: string
  readonly fxRate: string
  readonly occurredOn: string
  /** '' 代表未分類 */
  readonly categoryId: string
  readonly walletId: string
  readonly note: string
  readonly attribution: Attribution
  /** 付款人承擔比例，0–100（新增時付款人＝我） */
  readonly splitPercent: string
}

export type ExpenseFormField =
  | 'amount'
  | 'currency'
  | 'fxRate'
  | 'occurredOn'
  | 'categoryId'
  | 'walletId'
  | 'note'
  | 'attribution'
  | 'splitPercent'

export type ExpenseFormErrors = Partial<Record<ExpenseFormField, string>>

export interface ExpenseFormContext {
  readonly settlementCurrency: string
  /** 只包含「這本旅行帳本」的錢包（呼叫方先過濾） */
  readonly wallets: readonly Wallet[]
  readonly viewerUserId: string
  /**
   * 編輯既有支出時，錢包必須屬於「原本的付款人」。
   * 建立時省略（付款人一定是 viewerUserId）。
   */
  readonly walletOwnerUserId?: string
}

export function validateExpenseForm(
  values: ExpenseFormValues,
  context: ExpenseFormContext,
): ValidationResult<TransactionDraft, ExpenseFormErrors> {
  const errors: ExpenseFormErrors = {}

  const wallet = context.wallets.find((candidate) => candidate.id === values.walletId)
  const walletOwnerUserId = context.walletOwnerUserId ?? context.viewerUserId
  if (values.walletId.length === 0) {
    errors.walletId = '請選擇付款錢包'
  } else if (wallet === undefined) {
    errors.walletId = '找不到這個錢包，請重新載入後再試'
  } else if (wallet.ownerUserId !== walletOwnerUserId) {
    errors.walletId =
      context.walletOwnerUserId === undefined
        ? '只能使用自己的錢包記帳'
        : '請選擇這筆支出付款人的錢包'
  }

  const currencyValid = isSupportedCurrency(values.currency)
  if (!currencyValid) errors.currency = '不支援這個幣別'

  const amountMinor = currencyValid ? parseToMinor(values.amount, values.currency) : null
  if (amountMinor === null) {
    errors.amount = currencyValid
      ? `金額格式不正確（${values.currency} 最多 ${exponentOf(values.currency)} 位小數）`
      : '金額格式不正確'
  } else if (amountMinor <= 0) {
    errors.amount = '金額必須大於 0'
  }

  let fxRate = 1
  if (currencyValid && values.currency !== context.settlementCurrency) {
    const parsed = parseFxRate(values.fxRate)
    if (parsed === null) {
      errors.fxRate = `請輸入 1 ${values.currency} 兌 ${context.settlementCurrency} 的匯率`
    } else {
      fxRate = parsed
    }
  }

  if (!isValidDateKey(values.occurredOn)) errors.occurredOn = '請選擇支出日期'

  let splitRatio = 0.5
  if (values.attribution === 'shared') {
    const parsed = parsePercentRatio(values.splitPercent)
    if (parsed === null) {
      errors.splitPercent = '請輸入 0–100 的比例'
    } else {
      splitRatio = parsed
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  // 到這裡 amountMinor 一定不是 null（上面的錯誤已全部排除）。
  const safeAmountMinor = amountMinor ?? 0
  const baseAmountMinor = convertToBaseMinor(
    safeAmountMinor,
    values.currency,
    fxRate,
    context.settlementCurrency,
  )
  if (baseAmountMinor === null) {
    return { ok: false, errors: { amount: '金額太大，無法換算' } }
  }
  if (baseAmountMinor <= 0) {
    return { ok: false, errors: { amount: '換算後金額必須大於 0' } }
  }

  const note = values.note.trim()

  return {
    ok: true,
    value: {
      walletId: values.walletId,
      categoryId: values.categoryId.length > 0 ? values.categoryId : null,
      kind: 'expense',
      amountMinor: safeAmountMinor,
      currency: values.currency,
      fxRate,
      baseAmountMinor,
      occurredOn: values.occurredOn,
      note: note.length > 0 ? note : null,
      attribution: values.attribution,
      splitRatio,
    },
  }
}

// ---------------------------------------------------------------------------
// 選單選項（UI 與測試共用）
// ---------------------------------------------------------------------------

export interface TripFormOption {
  readonly label: string
  readonly value: string
}

/** 支出分類選項：第一項固定是「未分類」（categoryId = '' → null）。 */
export function categoryOptions(categories: readonly Category[]): readonly TripFormOption[] {
  return [
    { label: '未分類', value: '' },
    ...categories
      .filter((category) => category.kind === 'expense')
      .map((category) => ({ label: category.name, value: category.id })),
  ]
}

export function walletOptions(wallets: readonly Wallet[]): readonly TripFormOption[] {
  return wallets.map((wallet) => ({
    label: `${wallet.name}（${wallet.currency}）`,
    value: wallet.id,
  }))
}
