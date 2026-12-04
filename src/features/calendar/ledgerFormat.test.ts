import { describe, expect, it } from 'vitest'

import {
  attributionLabel,
  dayNetLabel,
  formatLedgerCount,
  formatMoney,
  formatShareMoney,
} from './ledgerFormat'

describe('dayNetLabel', () => {
  it('淨額 0 不顯示', () => {
    expect(dayNetLabel(0, 'HKD')).toBeNull()
  })

  it('小於 1000 主單位用 formatMinor 的完整金額', () => {
    // 320.00 HKD（最小單位 32000）
    expect(dayNetLabel(-32000, 'HKD')).toEqual({ text: '−320.00', tone: 'expense' })
    // 123.40 HKD
    expect(dayNetLabel(12340, 'HKD')).toEqual({ text: '+123.40', tone: 'income' })
  })

  it('大於等於 1000 主單位簡寫成 k', () => {
    // 1,500.00 HKD
    expect(dayNetLabel(150000, 'HKD')).toEqual({ text: '+1.5k', tone: 'income' })
    // 12,345.60 HKD（四捨五入到 12k）
    expect(dayNetLabel(1234560, 'HKD')).toEqual({ text: '+12k', tone: 'income' })
  })

  it('JPY 沒有小數位，也照同一條規則簡寫', () => {
    expect(dayNetLabel(-900, 'JPY')).toEqual({ text: '−900', tone: 'expense' })
    expect(dayNetLabel(1500, 'JPY')).toEqual({ text: '+1.5k', tone: 'income' })
  })
})

describe('金額格式', () => {
  it('formatMoney 把負號放在幣別前', () => {
    expect(formatMoney(1234, 'HKD')).toBe('HKD 12.34')
    expect(formatMoney(-1234, 'HKD')).toBe('-HKD 12.34')
  })

  it('formatShareMoney 支出顯示負、收入顯示正', () => {
    expect(formatShareMoney(10050, 'expense', 'HKD')).toBe('-HKD 100.50')
    expect(formatShareMoney(10050, 'income', 'HKD')).toBe('HKD 100.50')
  })
})

describe('文字標籤', () => {
  it('筆數', () => {
    expect(formatLedgerCount(0)).toBe('沒有帳目')
    expect(formatLedgerCount(3)).toBe('3 筆')
  })

  it('共同／私人', () => {
    expect(attributionLabel('shared')).toBe('共同')
    expect(attributionLabel('self')).toBe('私人')
  })
})
