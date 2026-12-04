import { describe, expect, it } from 'vitest'
import {
  dateKeyToDayNumber,
  dayNumberToDateKey,
  expandOccurrences,
  isDateKey,
  weekdayOfDayNumber,
} from './recurrence'

// 2026-12-03 是週四（4）
const THU = '2026-12-03'

describe('日期工具', () => {
  it('日期字串驗證', () => {
    expect(isDateKey('2026-12-03')).toBe(true)
    expect(isDateKey('2026-2-3')).toBe(false)
    expect(isDateKey('2026-02-30')).toBe(false)
    expect(isDateKey('not-a-date')).toBe(false)
  })

  it('dayNumber 來回一致', () => {
    expect(dayNumberToDateKey(dateKeyToDayNumber(THU))).toBe(THU)
    expect(dayNumberToDateKey(dateKeyToDayNumber('2000-01-01'))).toBe('2000-01-01')
  })

  it('星期計算正確', () => {
    expect(weekdayOfDayNumber(dateKeyToDayNumber(THU))).toBe(4)
    expect(weekdayOfDayNumber(dateKeyToDayNumber('2026-12-06'))).toBe(0) // 週日
    expect(weekdayOfDayNumber(dateKeyToDayNumber('1970-01-01'))).toBe(4)
  })
})

describe('每日', () => {
  it('每天，範圍內全部', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-01',
        rule: { freq: 'daily', interval: 1 },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-05',
      }),
    ).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
  })

  it('每 3 天', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-01',
        rule: { freq: 'daily', interval: 3 },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-10',
      }),
    ).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10'])
  })

  it('範圍在系列開始之前 → 空', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-10',
        rule: { freq: 'daily', interval: 1 },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-05',
      }),
    ).toEqual([])
  })
})

describe('每週', () => {
  it('未指定星期時沿用起始日（週四）', () => {
    expect(
      expandOccurrences({
        startDate: THU,
        rule: { freq: 'weekly', interval: 1 },
        rangeStart: '2026-12-03',
        rangeEnd: '2026-12-17',
      }),
    ).toEqual(['2026-12-03', '2026-12-10', '2026-12-17'])
  })

  it('指定一週多天（一、三、五）', () => {
    // 2026-12-07 是週一
    expect(
      expandOccurrences({
        startDate: '2026-12-07',
        rule: { freq: 'weekly', interval: 1, byWeekday: [1, 3, 5] },
        rangeStart: '2026-12-07',
        rangeEnd: '2026-12-13',
      }),
    ).toEqual(['2026-12-07', '2026-12-09', '2026-12-11'])
  })

  it('多天＋每兩週', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-07',
        rule: { freq: 'weekly', interval: 2, byWeekday: [1, 3] },
        rangeStart: '2026-12-07',
        rangeEnd: '2026-12-27',
      }),
    ).toEqual(['2026-12-07', '2026-12-09', '2026-12-21', '2026-12-23'])
  })

  it('起始日之前的星期不會被算進來', () => {
    // 從週三開始，但規則是週一與週三 → 該週的週一要跳過
    expect(
      expandOccurrences({
        startDate: '2026-12-09',
        rule: { freq: 'weekly', interval: 1, byWeekday: [1, 3] },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-16',
      }),
    ).toEqual(['2026-12-09', '2026-12-14', '2026-12-16'])
  })
})

describe('每月', () => {
  it('每月 15 號', () => {
    expect(
      expandOccurrences({
        startDate: '2026-01-15',
        rule: { freq: 'monthly', interval: 1 },
        rangeStart: '2026-01-01',
        rangeEnd: '2026-03-31',
      }),
    ).toEqual(['2026-01-15', '2026-02-15', '2026-03-15'])
  })

  it('31 號遇到短月會夾到月底', () => {
    expect(
      expandOccurrences({
        startDate: '2026-01-31',
        rule: { freq: 'monthly', interval: 1 },
        rangeStart: '2026-01-01',
        rangeEnd: '2026-04-30',
      }),
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
  })

  it('每兩個月', () => {
    expect(
      expandOccurrences({
        startDate: '2026-01-10',
        rule: { freq: 'monthly', interval: 2 },
        rangeStart: '2026-01-01',
        rangeEnd: '2026-07-31',
      }),
    ).toEqual(['2026-01-10', '2026-03-10', '2026-05-10', '2026-07-10'])
  })
})

describe('每年', () => {
  it('2 月 29 日在非閏年夾到 28 日', () => {
    expect(
      expandOccurrences({
        startDate: '2024-02-29',
        rule: { freq: 'yearly', interval: 1 },
        rangeStart: '2024-01-01',
        rangeEnd: '2026-12-31',
      }),
    ).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
  })
})

describe('終止條件', () => {
  it('until 含當日', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-01',
        rule: { freq: 'daily', interval: 1, until: '2026-12-03' },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-10',
      }),
    ).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })

  it('count 由系列起始日計算，不受查詢範圍影響', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-01',
        rule: { freq: 'daily', interval: 1, count: 3 },
        rangeStart: '2026-12-02',
        rangeEnd: '2026-12-10',
      }),
    ).toEqual(['2026-12-02', '2026-12-03'])
  })

  it('count 在整段範圍內生效', () => {
    expect(
      expandOccurrences({
        startDate: '2026-12-01',
        rule: { freq: 'daily', interval: 1, count: 3 },
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-10',
      }),
    ).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })
})

describe('錯誤處理', () => {
  it('interval 不合法要拋錯', () => {
    expect(() =>
      expandOccurrences({
        startDate: THU,
        rule: { freq: 'daily', interval: 0 },
        rangeStart: THU,
        rangeEnd: THU,
      }),
    ).toThrow(/interval/)
  })

  it('日期格式錯誤要拋錯', () => {
    expect(() =>
      expandOccurrences({
        startDate: '2026/12/03',
        rule: { freq: 'daily', interval: 1 },
        rangeStart: THU,
        rangeEnd: THU,
      }),
    ).toThrow(/YYYY-MM-DD/)
  })

  it('maxOccurrences 會限制輸出量', () => {
    const out = expandOccurrences({
      startDate: '2026-01-01',
      rule: { freq: 'daily', interval: 1 },
      rangeStart: '2026-01-01',
      rangeEnd: '2026-12-31',
      maxOccurrences: 10,
    })
    expect(out).toHaveLength(10)
  })
})
