import type { Minor } from '../money'

/**
 * 對帳（reconciliation）—— 純函式（PROJECT.md §7.3-3）。
 *
 * 規則：使用者輸入「錢包實際餘額」，系統算出與計算餘額的差額，
 * 並轉成一筆**調整分錄**（不是直接改餘額）。
 *
 * 為什麼不直接改餘額：餘額一律由「期初 + 交易」推導（§7.3-2），
 * 直接改數字會讓歷史帳目與餘額永遠對不上，也失去審計依據。
 *
 * 差額方向：
 * - 實際 > 計算 → 錢比帳上多 → 記一筆「收入」調整
 * - 實際 < 計算 → 錢比帳上少 → 記一筆「支出」調整
 * - 相等 → 不需要任何分錄
 */

export type AdjustmentKind = 'income' | 'expense'

export interface AdjustmentPlan {
  /** 實際 − 計算；0 表示對得上 */
  readonly deltaMinor: Minor
  /** null 表示不需要分錄 */
  readonly kind: AdjustmentKind | null
  /** 調整金額（絕對值）；不需要分錄時為 0 */
  readonly amountMinor: Minor
}

export function planAdjustment(actualMinor: Minor, computedMinor: Minor): AdjustmentPlan {
  if (!Number.isFinite(actualMinor) || !Number.isFinite(computedMinor)) {
    throw new Error('對帳金額必須是有限數字')
  }

  const delta = actualMinor - computedMinor
  if (delta === 0) {
    return { deltaMinor: 0, kind: null, amountMinor: 0 }
  }

  return {
    deltaMinor: delta,
    kind: delta > 0 ? 'income' : 'expense',
    amountMinor: Math.abs(delta),
  }
}

/** 對帳後要寫進備註的文字，讓日後看得出這筆是調整而不是真實消費。 */
export function adjustmentNote(deltaMinor: Minor): string {
  const sign = deltaMinor > 0 ? '+' : '−'
  return `對帳調整（${sign}${Math.abs(deltaMinor)} 最小單位）`
}
