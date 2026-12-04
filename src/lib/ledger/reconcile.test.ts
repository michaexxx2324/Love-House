import { describe, expect, it } from 'vitest'
import { adjustmentNote, planAdjustment } from './reconcile'

describe('planAdjustment', () => {
  it('對得上時不需要分錄', () => {
    expect(planAdjustment(10000, 10000)).toEqual({ deltaMinor: 0, kind: null, amountMinor: 0 })
  })

  it('實際比計算多 → 收入調整', () => {
    expect(planAdjustment(10500, 10000)).toEqual({
      deltaMinor: 500,
      kind: 'income',
      amountMinor: 500,
    })
  })

  it('實際比計算少 → 支出調整', () => {
    expect(planAdjustment(9400, 10000)).toEqual({
      deltaMinor: -600,
      kind: 'expense',
      amountMinor: 600,
    })
  })

  it('負餘額（信用卡）也能對帳', () => {
    expect(planAdjustment(-5000, -4800)).toEqual({
      deltaMinor: -200,
      kind: 'expense',
      amountMinor: 200,
    })
  })

  it('非有限數要拋錯', () => {
    expect(() => planAdjustment(Number.NaN, 0)).toThrow()
    expect(() => planAdjustment(0, Number.POSITIVE_INFINITY)).toThrow()
  })
})

describe('adjustmentNote', () => {
  it('正差額用加號', () => {
    expect(adjustmentNote(500)).toContain('+')
  })

  it('負差額用減號', () => {
    expect(adjustmentNote(-500)).toContain('−')
  })

  it('標明是對帳調整', () => {
    expect(adjustmentNote(500)).toContain('對帳調整')
  })
})
