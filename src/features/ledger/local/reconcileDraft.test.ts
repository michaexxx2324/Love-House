import { describe, expect, it } from 'vitest'

import { adjustmentPreviewText, validateReconcileDraft } from './reconcileDraft'

describe('validateReconcileDraft', () => {
  it('空白輸入給中文提示，不產生分錄', () => {
    const result = validateReconcileDraft({ actual: '   ' }, 'HKD', 10000)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.actual).toBe('請輸入實際餘額')
  })

  it('格式錯（超過幣別小數位）給中文說明，不四捨五入', () => {
    const result = validateReconcileDraft({ actual: '12.345' }, 'HKD', 10000)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.actual).toContain('HKD')
      expect(result.errors.actual).toContain('2 位小數')
    }
  })

  it('JPY 沒有小數位，輸入小數要擋下來', () => {
    const result = validateReconcileDraft({ actual: '500.5' }, 'JPY', 0)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.actual).toContain('整數')
  })

  it('差額 0 → kind 為 null（對得上，不需要分錄）', () => {
    const result = validateReconcileDraft({ actual: '100.00' }, 'HKD', 10000)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.actualMinor).toBe(10000)
      expect(result.plan).toEqual({ deltaMinor: 0, kind: null, amountMinor: 0 })
    }
  })

  it('實際比計算多 → 收入調整', () => {
    const result = validateReconcileDraft({ actual: '105' }, 'HKD', 10000)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.plan).toEqual({ deltaMinor: 500, kind: 'income', amountMinor: 500 })
    }
  })

  it('實際比計算少 → 支出調整', () => {
    const result = validateReconcileDraft({ actual: '94' }, 'HKD', 10000)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.plan).toEqual({ deltaMinor: -600, kind: 'expense', amountMinor: 600 })
    }
  })

  it('負餘額（信用卡）也能對帳', () => {
    const result = validateReconcileDraft({ actual: '-50' }, 'HKD', -4800)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.actualMinor).toBe(-5000)
      expect(result.plan).toEqual({ deltaMinor: -200, kind: 'expense', amountMinor: 200 })
    }
  })
})

describe('adjustmentPreviewText', () => {
  it('差額 0：對得上，不需要調整', () => {
    expect(adjustmentPreviewText({ deltaMinor: 0, kind: null, amountMinor: 0 }, 'HKD')).toBe(
      '對得上，不需要調整',
    )
  })

  it('正差額：會新增收入調整（帶 + 號）', () => {
    expect(
      adjustmentPreviewText({ deltaMinor: 500, kind: 'income', amountMinor: 500 }, 'HKD'),
    ).toBe('會新增一筆收入調整 +HKD 5.00')
  })

  it('負差額：會新增支出調整（帶 − 號）', () => {
    expect(
      adjustmentPreviewText({ deltaMinor: -600, kind: 'expense', amountMinor: 600 }, 'HKD'),
    ).toBe('會新增一筆支出調整 −HKD 6.00')
  })

  it('0 位小數幣別不補 ".00"', () => {
    expect(
      adjustmentPreviewText({ deltaMinor: 500, kind: 'income', amountMinor: 500 }, 'JPY'),
    ).toBe('會新增一筆收入調整 +JPY 500')
  })
})
