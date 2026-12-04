/**
 * 幣別表 — 單一真相來源。
 *
 * 規則（PROJECT.md §7.3-4）：金額一律以「最小單位整數」儲存，
 * 小數位由本表的 exponent 決定。JPY／KRW／VND／IDR 為 0 位，
 * 其餘多數為 2 位。任何畫面都不得自行假設「除以 100」。
 */

export interface CurrencyDef {
  /** ISO 4217 code */
  readonly code: string
  /** 小數位數（0 或 2；目前專案只用這兩種） */
  readonly exponent: number
  /** 下拉選單顯示用名稱（繁中） */
  readonly name: string
}

export const CURRENCIES: readonly CurrencyDef[] = [
  { code: 'HKD', exponent: 2, name: '港幣' },
  { code: 'JPY', exponent: 0, name: '日圓' },
  { code: 'KRW', exponent: 0, name: '韓元' },
  { code: 'TWD', exponent: 2, name: '新台幣' },
  { code: 'CNY', exponent: 2, name: '人民幣' },
  { code: 'USD', exponent: 2, name: '美元' },
  { code: 'EUR', exponent: 2, name: '歐元' },
  { code: 'GBP', exponent: 2, name: '英鎊' },
  { code: 'SGD', exponent: 2, name: '新加坡元' },
  { code: 'THB', exponent: 2, name: '泰銖' },
  { code: 'MYR', exponent: 2, name: '馬來西亞令吉' },
  { code: 'PHP', exponent: 2, name: '菲律賓披索' },
  { code: 'AUD', exponent: 2, name: '澳元' },
  { code: 'CAD', exponent: 2, name: '加元' },
  { code: 'CHF', exponent: 2, name: '瑞士法郎' },
  { code: 'IDR', exponent: 0, name: '印尼盾' },
  { code: 'VND', exponent: 0, name: '越南盾' },
] as const

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]))

/** 支援的幣別代碼（大寫）。 */
export const CURRENCY_CODES = CURRENCIES.map((c) => c.code)

export function isSupportedCurrency(code: string): boolean {
  return BY_CODE.has(code.toUpperCase())
}

/**
 * 取得幣別小數位。未知幣別一律拋錯，不回退成 2 ——
 * 靜默回退會讓金額默默算錯，比直接失敗更危險。
 */
export function exponentOf(code: string): number {
  const def = BY_CODE.get(code.toUpperCase())
  if (!def) throw new Error(`Unsupported currency: ${code}`)
  return def.exponent
}

export function currencyName(code: string): string {
  return BY_CODE.get(code.toUpperCase())?.name ?? code
}

/** 下拉選單用：{ label, value }。 */
export function currencyOptions(): { label: string; value: string }[] {
  return CURRENCIES.map((c) => ({ label: `${c.code} ${c.name}`, value: c.code }))
}
