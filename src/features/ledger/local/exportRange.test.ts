import { describe, expect, it } from 'vitest'

import {
  ALL_TIME_RANGE,
  currentMonthToDateRange,
  currentYearToDateRange,
  daysInMonth,
  defaultExportRange,
  formatRangeLabel,
  isRangeValid,
  parseDateKey,
  presetOfRange,
  previousMonthRange,
  rangeForPreset,
  rangeOfMonthKey,
  rangeValidationMessage,
} from './exportRange'

describe('daysInMonth', () => {
  it('閏年二月是 29 天，平年 28 天', () => {
    expect(daysInMonth(2028, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(2000, 2)).toBe(29)
    expect(daysInMonth(2100, 2)).toBe(28)
    expect(daysInMonth(2026, 12)).toBe(31)
    expect(daysInMonth(2026, 4)).toBe(30)
  })
})

describe('parseDateKey', () => {
  it('合法日期回年月日', () => {
    expect(parseDateKey('2026-12-03')).toEqual({ year: 2026, month: 12, day: 3 })
    expect(parseDateKey('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 })
  })

  it('格式或日曆不合法一律回 null（不猜、不補值）', () => {
    expect(parseDateKey('2026-12-3')).toBeNull()
    expect(parseDateKey('2026-13-01')).toBeNull()
    expect(parseDateKey('2026-02-30')).toBeNull()
    expect(parseDateKey('2026-00-10')).toBeNull()
    expect(parseDateKey('')).toBeNull()
    expect(parseDateKey('abc')).toBeNull()
  })
})

describe('rangeOfMonthKey', () => {
  it('回傳該月第一天到最後一天（含閏年二月）', () => {
    expect(rangeOfMonthKey('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(rangeOfMonthKey('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(rangeOfMonthKey('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('月份字串不合法回 null', () => {
    expect(rangeOfMonthKey('2026-13')).toBeNull()
    expect(rangeOfMonthKey('2026-1')).toBeNull()
    expect(rangeOfMonthKey('')).toBeNull()
  })
})

describe('currentMonthToDateRange', () => {
  it('本月 1 號到今天（不是月底）', () => {
    expect(currentMonthToDateRange('2026-12-03')).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
    })
  })

  it('今天不合法回 null', () => {
    expect(currentMonthToDateRange('2026-02-30')).toBeNull()
  })
})

describe('previousMonthRange', () => {
  it('一般月份的上一整個月', () => {
    expect(previousMonthRange('2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('一月要跨到去年十二月', () => {
    expect(previousMonthRange('2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })
})

describe('currentYearToDateRange', () => {
  it('今年 1 月 1 日到今天', () => {
    expect(currentYearToDateRange('2026-12-03')).toEqual({
      from: '2026-01-01',
      to: '2026-12-03',
    })
  })
})

describe('rangeForPreset', () => {
  const today = '2026-12-03'

  it('本月＝1 號到今天、上月＝上個完整月、今年＝1 月 1 日到今天', () => {
    expect(rangeForPreset('thisMonth', today)).toEqual({ from: '2026-12-01', to: today })
    expect(rangeForPreset('lastMonth', today)).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    })
    expect(rangeForPreset('thisYear', today)).toEqual({ from: '2026-01-01', to: today })
  })

  it('全部＝1970-01-01 ～ 2999-12-31', () => {
    expect(rangeForPreset('all', today)).toEqual(ALL_TIME_RANGE)
    expect(ALL_TIME_RANGE).toEqual({ from: '1970-01-01', to: '2999-12-31' })
  })
})

describe('defaultExportRange', () => {
  it('預設就是本月 1 號到今天', () => {
    expect(defaultExportRange('2026-12-03')).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
    })
  })

  it('todayKey 壞掉時退回「全部」，仍給出合法範圍', () => {
    expect(defaultExportRange('not-a-date')).toEqual(ALL_TIME_RANGE)
  })
})

describe('presetOfRange', () => {
  const today = '2026-12-03'

  it('看得出目前範圍對應哪個快速選項', () => {
    expect(presetOfRange({ from: '2026-12-01', to: today }, today)).toBe('thisMonth')
    expect(presetOfRange({ from: '2026-11-01', to: '2026-11-30' }, today)).toBe('lastMonth')
    expect(presetOfRange({ from: '2026-01-01', to: today }, today)).toBe('thisYear')
    expect(presetOfRange(ALL_TIME_RANGE, today)).toBe('all')
  })

  it('自訂範圍回 null（chips 全部不選）', () => {
    expect(presetOfRange({ from: '2026-05-01', to: '2026-06-30' }, today)).toBeNull()
  })
})

describe('rangeValidationMessage', () => {
  it('合法範圍回 null', () => {
    expect(rangeValidationMessage('2026-01-01', '2026-01-31')).toBeNull()
    expect(rangeValidationMessage('2026-01-01', '2026-01-01')).toBeNull()
  })

  it('從晚於到要給中文錯誤', () => {
    const message = rangeValidationMessage('2026-02-01', '2026-01-31')
    expect(message).toBe('「從」日期不能晚於「到」日期，請調整後再匯出。')
  })

  it('日期字串不合法要各自說明', () => {
    expect(rangeValidationMessage('2026-1-01', '2026-01-31')).toContain('「從」日期不合法')
    expect(rangeValidationMessage('2026-01-01', '2026-02-30')).toContain('「到」日期不合法')
  })

  it('isRangeValid 與訊息一致', () => {
    expect(isRangeValid('2026-01-01', '2026-01-31')).toBe(true)
    expect(isRangeValid('2026-02-01', '2026-01-31')).toBe(false)
  })
})

describe('formatRangeLabel', () => {
  it('用同一個格式顯示範圍', () => {
    expect(formatRangeLabel({ from: '2026-01-01', to: '2026-01-31' })).toBe(
      '2026-01-01 ～ 2026-01-31',
    )
  })
})
