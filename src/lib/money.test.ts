import { describe, expect, it } from 'vitest'
import { decimalToMinor, formatMinor, minorToDecimal, parseToMinor, sumMinor } from './money'

describe('formatMinor', () => {
  it('HKD 兩位小數與千分位', () => {
    expect(formatMinor(123456, 'HKD')).toBe('1,234.56')
    expect(formatMinor(5, 'HKD')).toBe('0.05')
    expect(formatMinor(100, 'HKD')).toBe('1.00')
    expect(formatMinor(-1230, 'HKD')).toBe('-12.30')
  })

  it('JPY 沒有小數', () => {
    expect(formatMinor(123456, 'JPY')).toBe('123,456')
    expect(formatMinor(0, 'JPY')).toBe('0')
  })

  it('零值不會變成空字串', () => {
    expect(formatMinor(0, 'HKD')).toBe('0.00')
  })
})

describe('parseToMinor', () => {
  it('接受常見輸入格式', () => {
    expect(parseToMinor('1,234.50', 'HKD')).toBe(123450)
    expect(parseToMinor('1234.5', 'HKD')).toBe(123450)
    expect(parseToMinor(' 12 ', 'HKD')).toBe(1200)
    expect(parseToMinor('$12', 'HKD')).toBe(1200)
  })

  it('小數位超出幣別精度時回 null（不默默四捨五入）', () => {
    expect(parseToMinor('12.345', 'HKD')).toBeNull()
    expect(parseToMinor('12.5', 'JPY')).toBeNull()
  })

  it('無效輸入回 null', () => {
    expect(parseToMinor('', 'HKD')).toBeNull()
    expect(parseToMinor('-', 'HKD')).toBeNull()
    expect(parseToMinor('abc', 'HKD')).toBeNull()
    expect(parseToMinor('1.2.3', 'HKD')).toBeNull()
  })

  it('負數支援（退款）', () => {
    expect(parseToMinor('-12.30', 'HKD')).toBe(-1230)
  })
})

describe('轉換與加總', () => {
  it('decimal <-> minor 來回一致', () => {
    expect(decimalToMinor(1234.56, 'HKD')).toBe(123456)
    expect(minorToDecimal(123456, 'HKD')).toBe(1234.56)
    expect(decimalToMinor(1200, 'JPY')).toBe(1200)
  })

  it('sumMinor 保持整數', () => {
    expect(sumMinor([1, 2, 3])).toBe(6)
    expect(sumMinor([])).toBe(0)
  })
})
