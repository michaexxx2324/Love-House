import type { AdjustmentPlan } from '../../../lib/ledger/reconcile'
import { planAdjustment } from '../../../lib/ledger/reconcile'
import type { Minor } from '../../../lib/money'
import { parseToMinor } from '../../../lib/money'
import { formatMoney } from './format'
import { amountFormatMessage } from './validation'

/**
 * 錢包對帳的草稿與預覽（PROJECT.md §7.3-2、§7.3-3）。
 *
 * 規則：
 * - 使用者只輸入「實際餘額」；計算餘額由 walletBalanceMinor 提供（畫面算好傳進來）。
 * - 差額一律交給 lib/ledger/reconcile.planAdjustment 決定方向與金額，
 *   這裡不自己判斷正負（避免兩套規則）。
 * - 差額 0 就是對得上，不建立任何分錄。
 * - 格式錯誤回中文訊息，不四捨五入（lib/money 的約定）。
 *
 * 純函式：不呼叫 repo、不讀時鐘，方便測試。
 */

export interface ReconcileDraft {
  /** 使用者輸入的實際餘額（字串；可為負，例如信用卡） */
  readonly actual: string
}

export type ReconcileField = keyof ReconcileDraft

export type ReconcileErrors = Partial<Record<ReconcileField, string>>

export type ReconcileResult =
  | {
      readonly ok: true
      readonly actualMinor: Minor
      readonly plan: AdjustmentPlan
    }
  | {
      readonly ok: false
      readonly errors: ReconcileErrors
    }

/**
 * 驗證實際餘額並產生調整分錄計畫。
 *
 * 空白→提示輸入；格式錯→依幣別說明小數位；其餘一律交給 planAdjustment。
 * 負餘額（信用卡）是合法的，不特別擋。
 */
export function validateReconcileDraft(
  draft: ReconcileDraft,
  currency: string,
  computedMinor: Minor,
): ReconcileResult {
  const input = draft.actual.trim()
  if (input.length === 0) {
    return { ok: false, errors: { actual: '請輸入實際餘額' } }
  }

  const actualMinor = parseToMinor(input, currency)
  if (actualMinor === null) {
    return { ok: false, errors: { actual: amountFormatMessage(currency) } }
  }

  return { ok: true, actualMinor, plan: planAdjustment(actualMinor, computedMinor) }
}

/**
 * 即時預覽文字（畫面直接顯示，不再自己拼符號）。
 *
 * - 差額 0：「對得上，不需要調整」
 * - 正差額：「會新增一筆收入調整 +HKD 5.00」
 * - 負差額：「會新增一筆支出調整 −HKD 6.00」
 */
export function adjustmentPreviewText(plan: AdjustmentPlan, currency: string): string {
  if (plan.kind === null) return '對得上，不需要調整'

  const sign = plan.kind === 'income' ? '+' : '−'
  const amount = `${sign}${formatMoney(plan.amountMinor, currency)}`
  return plan.kind === 'income'
    ? `會新增一筆收入調整 ${amount}`
    : `會新增一筆支出調整 ${amount}`
}
