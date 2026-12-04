import type { TransactionKind, WalletType } from '../../../data/repos/types'
import type { Minor } from '../../../lib/money'
import type { Attribution } from '../../../lib/report/attribution'

/**
 * 表單的草稿型別（純 UI 狀態，不會離開 features/ledger/local）。
 *
 * 刻意全部用字串存輸入值：使用者打到一半的「1,2」或「.5」都必須能留在欄位裡，
 * 驗證與轉成最小單位整數只在按下儲存時發生（lib/money.parseToMinor）。
 */

/** 分攤：50／50 或自訂比例（§4.2.5）。 */
export type SplitMode = 'half' | 'custom'

export interface TransactionFormDraft {
  readonly amount: string
  readonly currency: string
  readonly kind: TransactionKind
  /** 付款錢包（支出／收入）；轉帳時是「來源錢包」 */
  readonly walletId: string
  /** 轉帳的目標錢包；非轉帳時不使用 */
  readonly toWalletId: string
  readonly categoryId: string | null
  /** YYYY-MM-DD */
  readonly occurredOn: string
  readonly note: string
  readonly attribution: Attribution
  readonly splitMode: SplitMode
  /** 只算我 / 算兩人時，付款人（我）承擔的百分比，例如 "50" */
  readonly customPercent: string
  /** 轉帳手續費；其他類型不使用 */
  readonly fee: string
}

export type TransactionFormField = keyof TransactionFormDraft

export type TransactionFormErrors = Partial<Record<TransactionFormField, string>>

/** 驗證通過後的輸入（最小單位整數、已正規化）。 */
export interface TransactionFormInput {
  readonly kind: TransactionKind
  readonly amountMinor: Minor
  readonly currency: string
  readonly walletId: string
  readonly toWalletId: string
  readonly categoryId: string | null
  readonly occurredOn: string
  readonly note: string | null
  readonly attribution: Attribution
  readonly splitRatio: number
  readonly feeMinor: Minor
}

export interface WalletFormDraft {
  readonly name: string
  readonly type: WalletType
  readonly currency: string
  /** 期初餘額（字串）；負數用於信用卡欠款（§7.4：負債用錢包模型） */
  readonly openingBalance: string
}

export type WalletFormField = keyof WalletFormDraft

export type WalletFormErrors = Partial<Record<WalletFormField, string>>

export interface WalletFormInput {
  readonly name: string
  readonly type: WalletType
  readonly currency: string
  readonly openingBalanceMinor: Minor
}

export interface GoalFormDraft {
  readonly name: string
  readonly target: string
  readonly currency: string
  /** 期限（YYYY-MM-DD）；空字串＝不設期限 */
  readonly targetDate: string
}

export type GoalFormField = keyof GoalFormDraft

export type GoalFormErrors = Partial<Record<GoalFormField, string>>

export interface GoalFormInput {
  readonly name: string
  readonly targetMinor: Minor
  readonly currency: string
  readonly targetDate: string | null
}

/** 存錢目標「存入／提出」的草稿：單一金額欄位，正數存入、負數提出。 */
export interface GoalAdjustDraft {
  readonly amount: string
}

export type GoalAdjustField = keyof GoalAdjustDraft

export type GoalAdjustErrors = Partial<Record<GoalAdjustField, string>>

/** 驗證通過後的變動量（正數存入、負數提出）。 */
export interface GoalAdjustInput {
  readonly deltaMinor: Minor
}

/** 下拉選單用；本地帳本的錢包、分類、幣別共用同一種形狀。 */
export interface SelectOption<T extends string> {
  readonly label: string
  readonly value: T
}
