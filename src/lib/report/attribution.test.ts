import { describe, expect, it } from 'vitest'
import { computeSplit, isConserved, shareForViewer } from './attribution'

describe('computeSplit', () => {
  it('50/50 整除', () => {
    expect(computeSplit(200, 0.5)).toEqual({ payer: 100, other: 100 })
  })

  it('尾數歸付款人', () => {
    // 201 對半分 → 100.5；付款人拿 101，對方 100
    expect(computeSplit(201, 0.5)).toEqual({ payer: 101, other: 100 })
  })

  it('自訂比例 7:3', () => {
    expect(computeSplit(201, 0.7)).toEqual({ payer: 141, other: 60 })
  })

  it('比例邊界', () => {
    expect(computeSplit(100, 0)).toEqual({ payer: 0, other: 100 })
    expect(computeSplit(100, 1)).toEqual({ payer: 100, other: 0 })
  })

  it('超出範圍的比例會被夾住', () => {
    expect(computeSplit(100, -0.5)).toEqual({ payer: 0, other: 100 })
    expect(computeSplit(100, 2)).toEqual({ payer: 100, other: 0 })
  })

  it('非有限數要拋錯', () => {
    expect(() => computeSplit(100, Number.NaN)).toThrow()
    expect(() => computeSplit(100, Number.POSITIVE_INFINITY)).toThrow()
  })

  it('金額必須是整數', () => {
    expect(() => computeSplit(100.5, 0.5)).toThrow()
  })

  it('任何比例下都守恆（payer + other === amount）', () => {
    for (let amount = 0; amount <= 500; amount += 7) {
      for (let pct = 0; pct <= 100; pct += 5) {
        const split = computeSplit(amount, pct / 100)
        expect(isConserved(amount, split)).toBe(true)
      }
    }
  })

  it('負數（退款）也守恆', () => {
    const split = computeSplit(-201, 0.5)
    expect(split.payer + split.other).toBe(-201)
  })
})

describe('shareForViewer', () => {
  it('self：只有付款人計入全額', () => {
    expect(
      shareForViewer({ amountMinor: 500, attribution: 'self', splitRatio: 0.5, viewerIsPayer: true }),
    ).toBe(500)
    expect(
      shareForViewer({ amountMinor: 500, attribution: 'self', splitRatio: 0.5, viewerIsPayer: false }),
    ).toBe(0)
  })

  it('shared：兩人各按比例', () => {
    expect(
      shareForViewer({ amountMinor: 200, attribution: 'shared', splitRatio: 0.5, viewerIsPayer: true }),
    ).toBe(100)
    expect(
      shareForViewer({ amountMinor: 200, attribution: 'shared', splitRatio: 0.5, viewerIsPayer: false }),
    ).toBe(100)
  })

  it('shared：兩邊相加等於原額', () => {
    const amount = 201
    const payer = shareForViewer({ amountMinor: amount, attribution: 'shared', splitRatio: 0.5, viewerIsPayer: true })
    const other = shareForViewer({ amountMinor: amount, attribution: 'shared', splitRatio: 0.5, viewerIsPayer: false })
    expect(payer + other).toBe(amount)
  })
})
