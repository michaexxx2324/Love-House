import { describe, expect, it } from 'vitest'

import {
  buildMonthGrid,
  dateKeyOf,
  dateKeyParts,
  dayOfMonth,
  flattenMonthGrid,
  groupByDate,
  isSameMonth,
  monthGridRange,
  shiftMonth,
  startOfMonthKey,
  weekdayOfDateKey,
} from './monthGrid'

// 2026-12-03 是週四（4）
const THU = '2026-12-03'

describe('buildMonthGrid', () => {
  it('固定 6×7，週一開頭，含前後補白', () => {
    const grid = buildMonthGrid(2026, 11, 1)

    expect(grid).toHaveLength(6)
    for (const week of grid) expect(week).toHaveLength(7)

    // 2026-12-01 是週二 → 格線從 2026-11-30（週一）開始
    expect(grid[0][0]).toBe('2026-11-30')
    expect(grid[0][1]).toBe('2026-12-01')
    expect(grid[5][6]).toBe('2027-01-10')
  })

  it('週日開頭時補白不同', () => {
    const grid = buildMonthGrid(2026, 11, 0)
    expect(grid[0][0]).toBe('2026-11-29')
    expect(grid[0][1]).toBe('2026-11-30')
  })

  it('不同月份高度一致（都是 6 列）', () => {
    expect(buildMonthGrid(2026, 1, 1)).toHaveLength(6) // 2026-02
    expect(buildMonthGrid(2026, 4, 1)).toHaveLength(6) // 2026-05
  })

  it('monthGridRange 與格線首尾一致', () => {
    const grid = buildMonthGrid(2026, 11, 1)
    expect(monthGridRange(2026, 11, 1)).toEqual({
      start: grid[0][0],
      end: grid[5][6],
    })
  })

  it('flattenMonthGrid 回傳 42 天', () => {
    const flat = flattenMonthGrid(buildMonthGrid(2026, 11, 1))
    expect(flat).toHaveLength(42)
    expect(flat[0]).toBe('2026-11-30')
    expect(flat[41]).toBe('2027-01-10')
  })

  it('不合法的月份或週起始日會丟錯，不靜默', () => {
    expect(() => buildMonthGrid(2026, 12)).toThrow()
    expect(() => buildMonthGrid(2026, -1)).toThrow()
    expect(() => buildMonthGrid(2026, 11, 7)).toThrow()
  })
})

describe('日期輔助', () => {
  it('日期鍵解析與星期', () => {
    expect(weekdayOfDateKey(THU)).toBe(4)
    expect(dateKeyParts(THU)).toEqual({ year: 2026, monthIndex: 11, day: 3 })
    expect(dayOfMonth(THU)).toBe(3)
    expect(dateKeyOf(2026, 11, 3)).toBe(THU)
    expect(startOfMonthKey(2026, 11)).toBe('2026-12-01')
  })

  it('isSameMonth 判斷', () => {
    expect(isSameMonth(THU, 2026, 11)).toBe(true)
    expect(isSameMonth('2026-11-30', 2026, 11)).toBe(false)
  })

  it('shiftMonth 正確跨年', () => {
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, monthIndex: 11 })
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, monthIndex: 0 })
    expect(shiftMonth(2026, 5, 0)).toEqual({ year: 2026, monthIndex: 5 })
  })
})

describe('groupByDate', () => {
  it('依日期鍵分組並保留順序', () => {
    const items = [
      { date: THU, value: 1 },
      { date: '2026-12-04', value: 2 },
      { date: THU, value: 3 },
    ]

    const grouped = groupByDate(items, (item) => item.date)

    expect(grouped.get(THU)?.map((item) => item.value)).toEqual([1, 3])
    expect(grouped.get('2026-12-04')?.map((item) => item.value)).toEqual([2])
    expect(grouped.get('2026-12-05')).toBeUndefined()
  })
})
