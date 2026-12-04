import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CYCLE_DAYS,
  estimateCycleDays,
  formatCycleSource,
  formatDaysUntil,
  formatFertileWindow,
  formatMonthDay,
  summarisePeriod,
  usablePeriodStarts,
} from './periodMath'

/** 固定「今天」：2026-12-04。 */
const TODAY = '2026-12-04'

describe('usablePeriodStarts', () => {
  it('去重、由舊到新、忽略未來與壞日期', () => {
    expect(
      usablePeriodStarts(
        ['2026-11-27', '2026-10-30', '2026-11-27', '2026-12-20', '2026-02-30'],
        TODAY,
      ),
    ).toEqual(['2026-10-30', '2026-11-27'])
  })

  it('沒有可用日期時回空陣列', () => {
    expect(usablePeriodStarts([], TODAY)).toEqual([])
    expect(usablePeriodStarts(['2026-12-20'], TODAY)).toEqual([])
    expect(usablePeriodStarts(['2026-11-01'], 'bad-today')).toEqual([])
  })
})

describe('estimateCycleDays', () => {
  it('不足 2 次記錄 → 預設 28 天、來源 default', () => {
    expect(estimateCycleDays([])).toEqual({
      days: DEFAULT_CYCLE_DAYS,
      source: 'default',
      intervalCount: 0,
    })
    expect(estimateCycleDays(['2026-11-01'])).toEqual({
      days: DEFAULT_CYCLE_DAYS,
      source: 'default',
      intervalCount: 0,
    })
  })

  it('取最近 3 次間隔平均並四捨五入', () => {
    // 28、29、29 → 平均 28.67 → 29
    expect(estimateCycleDays(['2026-08-31', '2026-09-28', '2026-10-27', '2026-11-25'])).toEqual({
      days: 29,
      source: 'averaged',
      intervalCount: 3,
    })
  })

  it('超過 3 次間隔時只用最近 3 次', () => {
    // 間隔 30、30、40、40 → 只取 30、40、40 → 36.67 → 37
    expect(
      estimateCycleDays([
        '2026-05-01',
        '2026-05-31',
        '2026-06-30',
        '2026-08-09',
        '2026-09-18',
      ]),
    ).toEqual({ days: 37, source: 'averaged', intervalCount: 3 })
  })

  it('平均後限制在 21–45 天', () => {
    // 間隔 16 → 平均 16 → 下限 21
    expect(estimateCycleDays(['2026-11-01', '2026-11-17'])).toEqual({
      days: 21,
      source: 'averaged',
      intervalCount: 1,
    })
    // 間隔 50 → 上限 45
    expect(estimateCycleDays(['2026-10-01', '2026-11-20'])).toEqual({
      days: 45,
      source: 'averaged',
      intervalCount: 1,
    })
  })

  it('間隔太短（<15）或太長（>60）不納入平均', () => {
    expect(estimateCycleDays(['2026-11-20', '2026-11-30'])).toEqual({
      days: DEFAULT_CYCLE_DAYS,
      source: 'default',
      intervalCount: 0,
    })
    expect(estimateCycleDays(['2026-06-01', '2026-11-20'])).toEqual({
      days: DEFAULT_CYCLE_DAYS,
      source: 'default',
      intervalCount: 0,
    })
  })
})

describe('summarisePeriod', () => {
  it('沒有今天的記錄 → null', () => {
    expect(summarisePeriod([], TODAY)).toBeNull()
    expect(summarisePeriod(['2026-12-20'], TODAY)).toBeNull()
  })

  it('單次記錄：目前週期第 8 天、預設 28 天、下次 12月25日、易孕期 12月6–12日', () => {
    expect(summarisePeriod(['2026-11-27'], TODAY)).toEqual({
      lastStartOn: '2026-11-27',
      cycleLengthDays: 28,
      cycleDay: 8,
      cycleSource: 'default',
      intervalCount: 0,
      nextStartOn: '2026-12-25',
      daysUntilNext: 21,
      fertileFromOn: '2026-12-06',
      fertileToOn: '2026-12-12',
    })
  })

  it('多次記錄：用平均週期，週期天數與下次日期跟著改', () => {
    const summary = summarisePeriod(
      ['2026-08-31', '2026-09-28', '2026-10-27', '2026-11-25'],
      TODAY,
    )
    expect(summary).not.toBeNull()
    expect(summary?.cycleLengthDays).toBe(29)
    expect(summary?.cycleSource).toBe('averaged')
    expect(summary?.lastStartOn).toBe('2026-11-25')
    expect(summary?.cycleDay).toBe(10)
    expect(summary?.nextStartOn).toBe('2026-12-24')
    expect(summary?.daysUntilNext).toBe(20)
  })

  it('預計日已過：daysUntilNext 為負，週期天數可超過週期長度', () => {
    const summary = summarisePeriod(['2026-11-01'], TODAY)
    expect(summary?.nextStartOn).toBe('2026-11-29')
    expect(summary?.daysUntilNext).toBe(-5)
    expect(summary?.cycleDay).toBe(34)
  })

  it('未來的記錄不參與預測，但仍在可用清單外', () => {
    const summary = summarisePeriod(['2026-11-01', '2026-12-20'], TODAY)
    expect(summary?.lastStartOn).toBe('2026-11-01')
  })

  it('同一天重複記錄：去重後不足一次間隔 → 預設值', () => {
    const summary = summarisePeriod(['2026-11-27', '2026-11-27'], TODAY)
    expect(summary?.cycleSource).toBe('default')
    expect(summary?.cycleDay).toBe(8)
  })
})

describe('顯示文字', () => {
  it('formatMonthDay 跨月與壞日期', () => {
    expect(formatMonthDay('2026-12-05')).toBe('12月5日')
    expect(formatMonthDay('2026-01-01')).toBe('1月1日')
    expect(formatMonthDay('bad')).toBe('bad')
  })

  it('formatDaysUntil：今天／還有／已過', () => {
    expect(formatDaysUntil(0)).toBe('今天')
    expect(formatDaysUntil(21)).toBe('還有 21 天')
    expect(formatDaysUntil(-5)).toBe('已過 5 天')
  })

  it('formatCycleSource 區分預設與平均', () => {
    const single = summarisePeriod(['2026-11-27'], TODAY)
    if (single === null) throw new Error('expected summary')
    expect(formatCycleSource(single)).toContain('預設 28 天')

    const averaged = summarisePeriod(
      ['2026-08-31', '2026-09-28', '2026-10-27', '2026-11-25'],
      TODAY,
    )
    if (averaged === null) throw new Error('expected summary')
    expect(formatCycleSource(averaged)).toBe('以最近 3 次平均 29 天估算')
  })

  it('formatFertileWindow 顯示估算區間', () => {
    const summary = summarisePeriod(['2026-11-27'], TODAY)
    if (summary === null) throw new Error('expected summary')
    expect(formatFertileWindow(summary)).toBe('12月6日–12月12日（估算）')
  })
})
