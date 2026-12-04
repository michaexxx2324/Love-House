import type { Category, Wallet } from '../../../data/repos/types'
import { exponentOf } from '../../../lib/currency'
import type { Minor } from '../../../lib/money'
import { parseToMinor } from '../../../lib/money'
import { formatMoney } from './format'
import { activeWallets } from './select'
import type {
  GoalAdjustErrors,
  GoalAdjustInput,
  GoalFormDraft,
  GoalFormErrors,
  GoalFormInput,
  TransactionFormDraft,
  TransactionFormErrors,
  TransactionFormInput,
  WalletFormDraft,
  WalletFormErrors,
  WalletFormInput,
} from './types'

/**
 * 表單驗證（PROJECT.md §4.2.5、§7.3-4、§7.3-9）。
 *
 * 原則：
 * 1. 金額只在這裡轉成最小單位整數；**格式不對就報錯，不四捨五入**（lib/money 的約定）。
 * 2. 所有錯誤訊息都在這層產生（繁中），畫面只負責顯示。
 * 3. 純函式：不呼叫 repo、不讀時鐘，方便測試與重用。
 */

export type ValidationResult<T, E> =
  | { readonly ok: true; readonly input: T }
  | { readonly ok: false; readonly errors: E }

/** YYYY-MM-DD 且是真實存在的日期（不讓 2026-02-31 這種值混過去）。 */
export function isValidDateKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const date = new Date(year, month - 1, day, 12)
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  )
}

function fractionDigits(currency: string): number | null {
  try {
    return exponentOf(currency)
  } catch {
    return null
  }
}

/** 依幣別小數位給出精確的錯誤說明（HKD 2 位、JPY／KRW 0 位）。 */
export function amountFormatMessage(currency: string): string {
  const digits = fractionDigits(currency)
  if (digits === null) return `不支援的幣別「${currency}」`
  if (digits === 0) return `金額必須是整數（${currency} 沒有小數位）`
  return `金額格式不正確（${currency} 最多 ${digits} 位小數）`
}

const MAX_NAME_LENGTH = 20

function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

/**
 * 交易驗證的額外規則（只有編輯既有交易時會用到）。
 *
 * 為什麼需要：歸檔錢包不該出現在「新增交易」的下拉，但**已存在**的交易
 * 可能還指著某個已歸檔的錢包。編輯其他欄位時不能因此被迫換錢包，
 * 所以只放行「這一筆原本的錢包」，不是全面開放已歸檔錢包。
 */
export interface TransactionValidationOptions {
  /** 允許保留的已歸檔錢包 id（僅限編輯時該筆交易原本的錢包）。 */
  readonly keepArchivedWalletIds?: readonly string[]
}

/**
 * 交易草稿 → 可寫入的最小單位整數。
 *
 * 注意（本地帳本的簡化，M2 明訂）：
 * - 本地帳本不做幣別換算，`fxRate` 固定 1、`baseAmountMinor` 等於原幣金額。
 *   匯率屬旅行記帳（§4.2.4）與 M3。
 * - 付款人一律是登入者：`TransactionDraft` 沒有 payerUserId，由 repository 補（§4.2.8）。
 */
export function validateTransactionDraft(
  draft: TransactionFormDraft,
  wallets: readonly Wallet[],
  categories: readonly Category[],
  options: TransactionValidationOptions = {},
): ValidationResult<TransactionFormInput, TransactionFormErrors> {
  const errors: TransactionFormErrors = {}

  const isTransfer = draft.kind === 'transfer'

  // ---- 金額 ----
  const amountMinor = parseToMinor(draft.amount, draft.currency)
  if (amountMinor === null) {
    errors.amount = amountFormatMessage(draft.currency)
  } else if (amountMinor <= 0) {
    errors.amount = '金額必須大於 0'
  }

  // ---- 錢包 ----
  const keepArchivedIds = new Set(options.keepArchivedWalletIds ?? [])
  const selectableWallets = [
    ...activeWallets(wallets),
    ...wallets.filter((wallet) => wallet.archived && keepArchivedIds.has(wallet.id)),
  ]
  const wallet = selectableWallets.find((item) => item.id === draft.walletId)
  if (wallet === undefined) {
    errors.walletId = isTransfer ? '請選擇轉出來源錢包' : '請選擇付款錢包'
  }

  let toWalletId = ''
  if (isTransfer) {
    toWalletId = draft.toWalletId
    const toWallet = selectableWallets.find((item) => item.id === toWalletId)
    if (toWallet === undefined) {
      errors.toWalletId = '請選擇轉入的目標錢包'
    } else if (wallet !== undefined && toWallet.id === wallet.id) {
      errors.toWalletId = '來源與目標錢包不能相同'
    }
  }

  // ---- 分類（依類型過濾；轉帳沒有分類）----
  let categoryId: string | null = null
  if (!isTransfer) {
    const kind = draft.kind === 'income' ? 'income' : 'expense'
    if (draft.categoryId !== null) {
      const category = categories.find((item) => item.id === draft.categoryId)
      if (category === undefined) {
        errors.categoryId = '找不到這個分類，請重新選擇'
      } else if (category.kind !== kind) {
        errors.categoryId = `這個分類屬於${
          category.kind === 'income' ? '收入' : '支出'
        }，請選擇對應類型的分類`
      } else {
        categoryId = category.id
      }
    }
  }

  // ---- 日期 ----
  if (!isValidDateKey(draft.occurredOn)) {
    errors.occurredOn = '請選擇交易日期'
  }

  // ---- 分攤（§4.2.5：預設 50／50，可切自訂比例）----
  let splitRatio = 0.5
  if (!isTransfer && draft.attribution === 'shared' && draft.splitMode === 'custom') {
    const match = /^\d{1,3}$/.exec(draft.customPercent.trim())
    const percent = match === null ? null : Number(draft.customPercent.trim())
    if (percent === null || percent < 0 || percent > 100) {
      errors.customPercent = '請輸入 0–100 的整數百分比'
    } else {
      splitRatio = percent / 100
    }
  }

  // ---- 手續費（只有轉帳有；空白＝0）----
  let feeMinor = 0
  if (isTransfer) {
    const feeInput = draft.fee.trim()
    if (feeInput.length > 0) {
      const parsedFee = parseToMinor(feeInput, draft.currency)
      if (parsedFee === null) {
        errors.fee = amountFormatMessage(draft.currency)
      } else if (parsedFee < 0) {
        errors.fee = '手續費不能是負數'
      } else {
        feeMinor = parsedFee
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    input: {
      kind: draft.kind,
      amountMinor: amountMinor ?? 0,
      currency: draft.currency,
      walletId: draft.walletId,
      toWalletId,
      categoryId,
      occurredOn: draft.occurredOn,
      note: trimmedOrNull(draft.note),
      attribution: isTransfer ? 'self' : draft.attribution,
      splitRatio,
      feeMinor,
    },
  }
}

/** 錢包草稿（§7.3-2：只能填期初餘額，當前餘額由交易推算）。 */
export function validateWalletDraft(
  draft: WalletFormDraft,
): ValidationResult<WalletFormInput, WalletFormErrors> {
  const errors: WalletFormErrors = {}

  const name = draft.name.trim()
  if (name.length === 0) {
    errors.name = '請輸入錢包名稱'
  } else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `名稱最多 ${MAX_NAME_LENGTH} 個字`
  }

  const openingBalanceMinor = parseToMinor(draft.openingBalance, draft.currency)
  if (openingBalanceMinor === null) {
    errors.openingBalance = amountFormatMessage(draft.currency)
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    input: {
      name,
      type: draft.type,
      currency: draft.currency,
      openingBalanceMinor: openingBalanceMinor ?? 0,
    },
  }
}

/** 存錢目標草稿（§4.2.2「存錢目標：目標金額、期限、進度」）。 */
export function validateGoalDraft(
  draft: GoalFormDraft,
): ValidationResult<GoalFormInput, GoalFormErrors> {
  const errors: GoalFormErrors = {}

  const name = draft.name.trim()
  if (name.length === 0) {
    errors.name = '請輸入目標名稱'
  } else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `名稱最多 ${MAX_NAME_LENGTH} 個字`
  }

  const targetMinor = parseToMinor(draft.target, draft.currency)
  if (targetMinor === null) {
    errors.target = amountFormatMessage(draft.currency)
  } else if (targetMinor <= 0) {
    errors.target = '目標金額必須大於 0'
  }

  const targetDateInput = draft.targetDate.trim()
  let targetDate: string | null = null
  if (targetDateInput.length > 0) {
    if (!isValidDateKey(targetDateInput)) {
      errors.targetDate = '請選擇有效的期限日期'
    } else {
      targetDate = targetDateInput
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    input: {
      name,
      targetMinor: targetMinor ?? 0,
      currency: draft.currency,
      targetDate,
    },
  }
}

/**
 * 存錢目標的「存入／提出」。
 *
 * 約定（依任務與 GoalRepo.addSaved 的語意）：
 * - 正數＝存入、負數＝提出；輸入 0 沒有意義，直接擋掉。
 * - 提出的上限是「目前已存金額」（repo 會拒絕負的 savedMinor），
 *   先在這一層給中文說明，不讓使用者看到底層錯誤字串。
 */
export function validateGoalAdjustDraft(
  amount: string,
  currency: string,
  savedMinor: Minor,
): ValidationResult<GoalAdjustInput, GoalAdjustErrors> {
  if (amount.trim().length === 0) {
    return { ok: false, errors: { amount: '請輸入金額（正數存入、負數提出）' } }
  }

  const deltaMinor = parseToMinor(amount, currency)
  if (deltaMinor === null) {
    return { ok: false, errors: { amount: amountFormatMessage(currency) } }
  }
  if (deltaMinor === 0) {
    return { ok: false, errors: { amount: '金額不能是 0（正數存入、負數提出）' } }
  }
  if (savedMinor + deltaMinor < 0) {
    return {
      ok: false,
      errors: {
        amount: `提出金額不能超過已存金額（目前 ${formatMoney(savedMinor, currency)}）`,
      },
    }
  }

  return { ok: true, input: { deltaMinor } }
}

