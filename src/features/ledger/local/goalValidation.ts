import type { Wallet } from '../../../data/repos/types'
import { exponentOf } from '../../../lib/currency'
import type { Minor } from '../../../lib/money'
import { parseToMinor } from '../../../lib/money'
import { formatMoney } from './format'
import { isValidDateKey } from './validation'

/**
 * 存錢目標「存入／提出」表單的草稿與驗證（2026-12-03 方案 A：真的從錢包扣錢）。
 *
 * 為什麼不放在 validation.ts：這次改版只允許動 GoalList.tsx 與 local/ 底下
 * 新增的檔案，既有檔案不改；所以把目標存款的規則集中在這個新檔案，
 * 維持「錯誤訊息全部在驗證層產生、畫面只負責顯示」的既有分工。
 *
 * 規則（與 GoalRepo.deposit 契約一致）：
 * - 金額不可空白、不可 0；正數＝存入、負數＝提出。
 * - 提出不可超過目前已存金額；後端也會擋，這裡先給中文說明。
 * - 必須選一個「未歸檔、屬於目前帳本」的錢包。
 * - 日期必須是 YYYY-MM-DD 的真實日期。
 * - 備註空白＝null。
 */

export interface GoalDepositFormDraft {
  /** 使用者輸入原樣（可能含逗號、空白、負號） */
  readonly amount: string
  readonly walletId: string
  /** YYYY-MM-DD */
  readonly occurredOn: string
  readonly note: string
}

export type GoalDepositFormField = keyof GoalDepositFormDraft

export type GoalDepositFormErrors = Partial<Record<GoalDepositFormField, string>>

/** 驗證通過後的輸入：金額已轉成最小單位整數（正存入、負提出）。 */
export interface GoalDepositFormInput {
  readonly amountMinor: Minor
  readonly walletId: string
  readonly occurredOn: string
  readonly note: string | null
}

export type GoalDepositValidationResult =
  | { readonly ok: true; readonly input: GoalDepositFormInput }
  | { readonly ok: false; readonly errors: GoalDepositFormErrors }

function fractionDigits(currency: string): number | null {
  try {
    return exponentOf(currency)
  } catch {
    return null
  }
}

/** 依幣別小數位給出精確的錯誤說明（HKD 2 位、JPY／KRW 0 位）。 */
function amountFormatMessage(currency: string): string {
  const digits = fractionDigits(currency)
  if (digits === null) return `不支援的幣別「${currency}」`
  if (digits === 0) return `金額必須是整數（${currency} 沒有小數位）`
  return `金額格式不正確（${currency} 最多 ${digits} 位小數）`
}

function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

/**
 * 存入／提出草稿 → 可寫入的最小單位整數。
 *
 * `selectableWallets` 必須是「已過濾」的清單（未歸檔、屬於目前帳本），
 * 由呼叫方用 goalFormat.activeLedgerWallets 算好；這裡只確認選到的 id 在清單內。
 */
export function validateGoalDepositDraft(
  draft: GoalDepositFormDraft,
  currency: string,
  savedMinor: Minor,
  selectableWallets: readonly Wallet[],
): GoalDepositValidationResult {
  const errors: GoalDepositFormErrors = {}

  // ---- 金額 ----
  let amountMinor: Minor | null = null
  if (draft.amount.trim().length === 0) {
    errors.amount = '請輸入金額（正數存入、負數提出）'
  } else {
    amountMinor = parseToMinor(draft.amount, currency)
    if (amountMinor === null) {
      errors.amount = amountFormatMessage(currency)
    } else if (amountMinor === 0) {
      errors.amount = '金額不能是 0（正數存入、負數提出）'
    } else if (savedMinor + amountMinor < 0) {
      errors.amount = `提出金額不能超過已存金額（目前 ${formatMoney(savedMinor, currency)}）`
    }
  }

  // ---- 錢包 ----
  const wallet = selectableWallets.find((item) => item.id === draft.walletId)
  if (wallet === undefined) {
    errors.walletId = '請選擇錢包（存入會從錢包扣錢，提出會把錢放回錢包）'
  }

  // ---- 日期 ----
  if (!isValidDateKey(draft.occurredOn)) {
    errors.occurredOn = '請選擇日期'
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    input: {
      amountMinor: amountMinor ?? 0,
      walletId: draft.walletId,
      occurredOn: draft.occurredOn,
      note: trimmedOrNull(draft.note),
    },
  }
}
