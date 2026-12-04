import { exponentOf } from './currency'

/**
 * 金額工具 — 全部以「最小單位整數」（minor units）處理。
 *
 * 禁止浮點數運算金額（PROJECT.md §8 架構紀律 3）。
 * 這些函式都是純函式，可直接單元測試。
 */

export type Minor = number

/** 把顯示用的小數金額轉成最小單位整數。 */
export function decimalToMinor(value: number, currency: string): Minor {
  const exp = exponentOf(currency)
  const factor = 10 ** exp
  return Math.round(value * factor)
}

/** 把最小單位整數轉成顯示用小數（僅用於顯示或與外部系統交換）。 */
export function minorToDecimal(minor: Minor, currency: string): number {
  const exp = exponentOf(currency)
  return minor / 10 ** exp
}

/** 千分位分組，不依賴 Intl，行為在 Node 與 Hermes 一致。 */
function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** 顯示用格式：例如 123456（HKD）→ "1,234.56"；123456（JPY）→ "123,456"。 */
export function formatMinor(minor: Minor, currency: string): string {
  const exp = exponentOf(currency)
  const negative = minor < 0
  const abs = Math.abs(Math.trunc(minor))
  const digits = String(abs).padStart(exp + 1, '0')
  const intPart = digits.slice(0, digits.length - exp)
  const fracPart = exp > 0 ? '.' + digits.slice(digits.length - exp) : ''
  return `${negative ? '-' : ''}${group(intPart)}${fracPart}`
}

/**
 * 解析使用者輸入的金額。
 *
 * 接受 "1,234.5"、"1 234.50"、"$12" 這類輸入，但**不接受**超過該幣別小數位的
 * 精確度（寧可回 null 讓使用者重打，也不要默默四捨五入）。
 */
export function parseToMinor(input: string, currency: string): Minor | null {
  const exp = exponentOf(currency)
  const cleaned = input.replace(/[,\s$]/g, '')
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null

  const match = /^-?(\d+)(?:\.(\d*))?$/.exec(cleaned)
  if (!match) return null

  const [, intPart, rawFrac = ''] = match
  if (rawFrac.length > exp) return null

  const fracPart = rawFrac.padEnd(exp, '0')
  const digits = `${intPart}${fracPart}`
  const value = Number(digits)
  if (!Number.isSafeInteger(value)) return null
  return cleaned.startsWith('-') ? -value : value
}

/** 兩筆金額相加，供報表聚合使用（保持整數）。 */
export function sumMinor(values: readonly Minor[]): Minor {
  return values.reduce((acc, v) => acc + v, 0)
}
