import type { Wallet } from '../../data/repos/types'
import { parseToMinor } from '../../lib/money'

/**
 * 從日曆快速記一筆的輸入驗證（M3.2、PROJECT.md §4.2.2）。
 *
 * 純函式：只依「表單字串 + 可選錢包」判斷，不碰 repo / React。
 * 日期固定由呼叫端（選取的那一天）決定，所以不在 draft 裡、也不給使用者改。
 */

/** 備註上限：與表單 maxLength 一致；超過就擋（不默默截斷）。 */
export const QUICK_EXPENSE_NOTE_MAX_LENGTH = 120

export interface QuickExpenseDraft {
  /** 使用者輸入的金額字串（例："128.50"） */
  readonly amount: string
  readonly walletId: string
  readonly categoryId: string | null
  readonly note: string
}

export interface QuickExpenseErrors {
  readonly amount?: string
  readonly walletId?: string
  readonly note?: string
}

export type QuickExpenseValidationResult =
  | {
      readonly ok: true
      /** 最小單位整數，必 > 0 */
      readonly amountMinor: number
      /** 去掉首尾空白；空字串轉 null */
      readonly note: string | null
    }
  | { readonly ok: false; readonly errors: QuickExpenseErrors }

/**
 * 驗證快速記帳表單。
 *
 * 金額用錢包幣別解析：JPY／KRW 不接受小數、HKD 最多 2 位，
 * 超過精確度一律回錯誤，寧可讓使用者重打也不默默四捨五入（lib/money 的契約）。
 */
export function validateQuickExpense(
  draft: QuickExpenseDraft,
  wallets: readonly Wallet[],
): QuickExpenseValidationResult {
  const errors: { amount?: string; walletId?: string; note?: string } = {}

  const wallet = wallets.find((item) => item.id === draft.walletId)
  if (wallet === undefined) errors.walletId = '請選擇錢包'

  const trimmedNote = draft.note.trim()
  if (trimmedNote.length > QUICK_EXPENSE_NOTE_MAX_LENGTH) {
    errors.note = `備註最多 ${QUICK_EXPENSE_NOTE_MAX_LENGTH} 字`
  }

  let amountMinor: number | null = null
  if (draft.amount.trim() === '') {
    errors.amount = '請輸入金額'
  } else if (wallet !== undefined) {
    amountMinor = parseToMinor(draft.amount, wallet.currency)
    if (amountMinor === null) {
      errors.amount = '請輸入有效的金額'
    } else if (amountMinor <= 0) {
      errors.amount = '金額必須大於 0'
    }
  }

  if (
    errors.amount !== undefined ||
    errors.walletId !== undefined ||
    errors.note !== undefined ||
    amountMinor === null
  ) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    amountMinor,
    note: trimmedNote.length === 0 ? null : trimmedNote,
  }
}
