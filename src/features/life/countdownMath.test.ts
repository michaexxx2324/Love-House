import { describe, expect, it } from 'vitest'

import type { Countdown } from '../../data/repos/types'
import {
  countdownTiming,
  formatCountdownSummary,
  formatCountdownTarget,
  formatOccurrenceYear,
  groupCountdowns,
  nextYearlyOccurrenceOn,
} from './countdownMath'

/** 固定「今天」：2026-12-04（星期五）。 */
const TODAY = '2026-12-04'

function countdown(overrides: Partial<Countdown> & { readonly id: string }): Countdown {
  const { id, ...rest } = overrides
  return {
    id,
    coupleId: 'couple',
    ownerId: 'me',
    title: `倒數 ${id}`,
    notes: null,
    targetOn: TODAY,
    repeatsYearly: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    deletedAt: null,
    ...rest,
  }
}

describe('nextYearlyOccurrenceOn', () => {
  it('今年的月日未過 → 今年；已過 → 明年', () => {
    expect(nextYearlyOccurrenceOn('2020-05-20', TODAY)).toBe('2027-05-20')
    expect(nextYearlyOccurrenceOn('2026-12-25', TODAY)).toBe('2026-12-25')
    expect(nextYearlyOccurrenceOn('2020-12-04', TODAY)).toBe('2026-12-04')
  })

  it('跨年：12月31日看1月1日 → 明年', () => {
    expect(nextYearlyOccurrenceOn('2020-01-01', '2026-12-31')).toBe('2027-01-01')
    expect(nextYearlyOccurrenceOn('2020-12-31', '2026-12-31')).toBe('2026-12-31')
  })

  it('2月29日：平年落在2月28日，閏年維持2月29日', () => {
    expect(nextYearlyOccurrenceOn('2020-02-29', '2026-02-27')).toBe('2026-02-28')
    expect(nextYearlyOccurrenceOn('2020-02-29', '2026-02-28')).toBe('2026-02-28')
    expect(nextYearlyOccurrenceOn('2020-02-29', '2026-03-01')).toBe('2027-02-28')
    expect(nextYearlyOccurrenceOn('2020-02-29', '2024-02-28')).toBe('2024-02-29')
    expect(nextYearlyOccurrenceOn('2020-02-29', '2024-02-29')).toBe('2024-02-29')
  })
})

describe('countdownTiming', () => {
  it('每年重複：今天、還有 N 天', () => {
    expect(countdownTiming(countdown({ id: 'a', targetOn: TODAY, repeatsYearly: true }), TODAY)).toEqual(
      { kind: 'today', days: 0, occurrenceOn: TODAY },
    )

    const timing = countdownTiming(
      countdown({ id: 'b', targetOn: '2020-05-20', repeatsYearly: true }),
      TODAY,
    )
    expect(timing).toEqual({ kind: 'upcoming', days: 167, occurrenceOn: '2027-05-20' })
  })

  it('非每年重複：未來 → 還有；今天 → 就是今天；過去 → 已過', () => {
    expect(countdownTiming(countdown({ id: 'a', targetOn: '2026-12-20' }), TODAY)).toEqual({
      kind: 'upcoming',
      days: 16,
      occurrenceOn: '2026-12-20',
    })
    expect(countdownTiming(countdown({ id: 'b', targetOn: TODAY }), TODAY)).toEqual({
      kind: 'today',
      days: 0,
      occurrenceOn: TODAY,
    })
    expect(countdownTiming(countdown({ id: 'c', targetOn: '2025-12-04' }), TODAY)).toEqual({
      kind: 'elapsed',
      days: 365,
      occurrenceOn: '2025-12-04',
    })
  })

  it('跨年：12月31日看明年1月1日 → 還有 1 天', () => {
    expect(
      countdownTiming(countdown({ id: 'a', targetOn: '2027-01-01' }), '2026-12-31'),
    ).toEqual({ kind: 'upcoming', days: 1, occurrenceOn: '2027-01-01' })
  })

  it('2月29日目標在平年 2月28日就是今天', () => {
    expect(
      countdownTiming(
        countdown({ id: 'a', targetOn: '2020-02-29', repeatsYearly: true }),
        '2026-02-28',
      ),
    ).toEqual({ kind: 'today', days: 0, occurrenceOn: '2026-02-28' })
  })

  it('日期壞掉（只可能是壞資料）回 null，不拋錯', () => {
    expect(countdownTiming(countdown({ id: 'a', targetOn: '2026-02-30' }), TODAY)).toBeNull()
    expect(countdownTiming(countdown({ id: 'b', targetOn: TODAY }), 'bad-today')).toBeNull()
  })
})

describe('groupCountdowns', () => {
  it('即將到來由近到遠（今天最前），已過最近過的先；空組省略', () => {
    const groups = groupCountdowns(
      [
        countdown({ id: 'yearly', targetOn: '2020-05-20', repeatsYearly: true }),
        countdown({ id: 'future', targetOn: '2026-12-20' }),
        countdown({ id: 'today', targetOn: TODAY }),
        countdown({ id: 'old', targetOn: '2020-01-01' }),
        countdown({ id: 'recent', targetOn: '2026-11-24' }),
      ],
      TODAY,
    )

    expect(groups.map((group) => group.group)).toEqual(['upcoming', 'elapsed'])
    expect(groups.map((group) => group.title)).toEqual(['即將到來', '已過'])
    expect(groups[0]?.items.map((item) => item.countdown.id)).toEqual(['today', 'future', 'yearly'])
    expect(groups[1]?.items.map((item) => item.countdown.id)).toEqual(['recent', 'old'])
  })

  it('只有即將到來時不產生空的「已過」組', () => {
    const groups = groupCountdowns([countdown({ id: 'a', targetOn: '2026-12-20' })], TODAY)
    expect(groups.map((group) => group.group)).toEqual(['upcoming'])
  })

  it('空清單與壞資料都不顯示', () => {
    expect(groupCountdowns([], TODAY)).toEqual([])
    expect(groupCountdowns([countdown({ id: 'bad', targetOn: '2026-02-30' })], TODAY)).toEqual([])
  })
})

describe('顯示文字', () => {
  it('摘要：就是今天／還有 N 天／已過 N 天', () => {
    expect(formatCountdownSummary({ kind: 'today', days: 0, occurrenceOn: TODAY })).toBe(
      '就是今天',
    )
    expect(formatCountdownSummary({ kind: 'upcoming', days: 12, occurrenceOn: TODAY })).toBe(
      '還有 12 天',
    )
    expect(formatCountdownSummary({ kind: 'elapsed', days: 365, occurrenceOn: TODAY })).toBe(
      '已過 365 天',
    )
  })

  it('目標日：每年重複、同年、不同年', () => {
    const today = '2026-12-04'
    expect(
      formatCountdownTarget(
        countdown({ id: 'a', targetOn: '2020-05-20', repeatsYearly: true }),
        today,
      ),
    ).toBe('每年 5月20日')
    expect(formatCountdownTarget(countdown({ id: 'b', targetOn: '2026-12-25' }), today)).toBe(
      '12月25日',
    )
    expect(formatCountdownTarget(countdown({ id: 'c', targetOn: '2027-01-01' }), today)).toBe(
      '2027年1月1日',
    )
  })

  it('每年重複的下一次年份提示；非每年回 null', () => {
    const timing = countdownTiming(
      countdown({ id: 'a', targetOn: '2020-05-20', repeatsYearly: true }),
      TODAY,
    )
    if (timing === null) throw new Error('timing should not be null')
    expect(
      formatOccurrenceYear(countdown({ id: 'a', targetOn: '2020-05-20', repeatsYearly: true }), timing),
    ).toBe('2027年')

    const annual = countdownTiming(countdown({ id: 'b', targetOn: '2026-12-25' }), TODAY)
    if (annual === null) throw new Error('timing should not be null')
    expect(formatOccurrenceYear(countdown({ id: 'b', targetOn: '2026-12-25' }), annual)).toBeNull()
  })
})
