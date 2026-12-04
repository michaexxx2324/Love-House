import type { Minor } from '../money'

/**
 * 分攤規則（PROJECT.md §4.2.1、§4.2.5、§7.3-9）
 *
 * - `self`   ：只有付款人自己的帳。
 * - `shared` ：兩人都看得到，按 splitRatio 分攤。
 *
 * 尾數規則：除不盡的金額，尾數歸**付款人**，確保 payer + other === amount。
 * 這條規則是硬需求（S8）：兩邊合計多一元或少一元，月結就會對不上。
 */

export type Attribution = 'self' | 'shared'

export interface SplitResult {
  /** 付款人自己承擔（或整筆計入）的金額 */
  readonly payer: Minor
  /** 對方承擔的金額；`self` 時為 0 */
  readonly other: Minor
}

function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    throw new Error(`splitRatio must be a finite number, got ${ratio}`)
  }
  return Math.min(1, Math.max(0, ratio))
}

/**
 * 依比例拆分一筆金額。
 *
 * @param amountMinor 交易金額（最小單位）。負數（退款）也支援。
 * @param splitRatio  付款人承擔的比例，0–1。超出範圍會被夾住。
 */
export function computeSplit(amountMinor: Minor, splitRatio: number): SplitResult {
  if (!Number.isInteger(amountMinor)) {
    throw new Error(`amount must be an integer in minor units, got ${amountMinor}`)
  }
  const ratio = clampRatio(splitRatio)
  const payer = Math.round(amountMinor * ratio)
  const other = amountMinor - payer
  return { payer, other }
}

/**
 * 從**某一位使用者**的角度看這筆交易他承擔多少。
 *
 * 非付款人看 `self` 交易時回 0 —— 但實務上他根本看不到這筆資料（RLS 擋掉），
 * 這裡回 0 只是讓報表函式有明確行為，不是權限控制。
 */
export function shareForViewer(input: {
  readonly amountMinor: Minor
  readonly attribution: Attribution
  readonly splitRatio: number
  readonly viewerIsPayer: boolean
}): Minor {
  const { amountMinor, attribution, splitRatio, viewerIsPayer } = input

  if (attribution === 'self') {
    return viewerIsPayer ? amountMinor : 0
  }

  const { payer, other } = computeSplit(amountMinor, splitRatio)
  return viewerIsPayer ? payer : other
}

/** 供測試與除錯：確認拆分結果永遠守恆。 */
export function isConserved(amountMinor: Minor, split: SplitResult): boolean {
  return split.payer + split.other === amountMinor
}
