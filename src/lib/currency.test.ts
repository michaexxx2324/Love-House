import { describe, expect, it } from 'vitest'
import { exponentOf, isSupportedCurrency, CURRENCIES } from './currency'

describe('currency', () => {
  it('回傳正確小數位', () => {
    expect(exponentOf('HKD')).toBe(2)
    expect(exponentOf('JPY')).toBe(0)
    expect(exponentOf('KRW')).toBe(0)
    expect(exponentOf('TWD')).toBe(2)
  })

  it('大小寫不敏感', () => {
    expect(exponentOf('jpy')).toBe(0)
    expect(isSupportedCurrency('hkd')).toBe(true)
  })

  it('未知幣別要拋錯，不是回退成 2 位', () => {
    expect(() => exponentOf('XYZ')).toThrow(/Unsupported currency/)
  })

  it('幣別代碼不重複', () => {
    const codes = CURRENCIES.map((c) => c.code)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('只接受 0 或 2 位小數（本專案的簡化前提）', () => {
    for (const c of CURRENCIES) {
      expect([0, 2]).toContain(c.exponent)
    }
  })
})
