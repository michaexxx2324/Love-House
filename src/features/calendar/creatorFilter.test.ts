import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../../data/repos/types'
import {
  creatorFilterLabel,
  creatorFilterOptions,
  filterOccurrencesByCreator,
} from './creatorFilter'
import type { CalendarOccurrence } from './types'

const VIEWER = 'user-me'
const PARTNER = 'user-partner'

function event(id: string, ownerId: string): CalendarEvent {
  return {
    id,
    coupleId: 'couple',
    ownerId,
    title: `行程 ${id}`,
    notes: null,
    startsOn: '2026-12-04',
    startsAt: null,
    endsOn: null,
    endsAt: null,
    allDay: true,
    recurrence: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    deletedAt: null,
  }
}

function occurrence(id: string, ownerId: string, date: string): CalendarOccurrence {
  return { event: event(id, ownerId), occurrenceDate: date }
}

describe('creatorFilterOptions', () => {
  it('對方 id 未知時只提供全部與我', () => {
    expect(creatorFilterOptions(false).map((option) => option.value)).toEqual(['all', 'me'])
    expect(creatorFilterOptions(true).map((option) => option.value)).toEqual([
      'all',
      'me',
      'partner',
    ])
  })

  it('標籤固定為全部／我／對方；可換成自訂名稱', () => {
    expect(creatorFilterOptions(true).map((option) => option.label)).toEqual([
      '全部',
      '我',
      '對方',
    ])
    expect(creatorFilterLabel('all')).toBe('全部')
    expect(creatorFilterLabel('me')).toBe('我')
    expect(creatorFilterLabel('partner')).toBe('對方')

    expect(
      creatorFilterOptions(true, 'Michael', 'Vivian').map((option) => option.label),
    ).toEqual(['全部', 'Michael', 'Vivian'])
    expect(creatorFilterLabel('partner', 'Michael', 'Vivian')).toBe('Vivian')
  })
})

describe('filterOccurrencesByCreator', () => {
  it("'all' 原樣回傳，不複製", () => {
    const byDate = new Map<string, readonly CalendarOccurrence[]>([
      ['2026-12-04', [occurrence('a', VIEWER, '2026-12-04')]],
    ])
    expect(filterOccurrencesByCreator(byDate, 'all', VIEWER, PARTNER)).toBe(byDate)
  })

  it("'me' 只留自己建立的事件，空的日期移除", () => {
    const mine = occurrence('mine', VIEWER, '2026-12-04')
    const theirs = occurrence('theirs', PARTNER, '2026-12-04')
    const onlyTheirs = occurrence('only-theirs', PARTNER, '2026-12-05')

    const filtered = filterOccurrencesByCreator(
      new Map([
        ['2026-12-04', [theirs, mine]],
        ['2026-12-05', [onlyTheirs]],
      ]),
      'me',
      VIEWER,
      PARTNER,
    )

    expect([...filtered.keys()]).toEqual(['2026-12-04'])
    expect(filtered.get('2026-12-04')?.map((item) => item.event.id)).toEqual(['mine'])
  })

  it("'partner' 只留對方建立的事件，並保留原本順序", () => {
    const first = occurrence('p1', PARTNER, '2026-12-04')
    const second = occurrence('p2', PARTNER, '2026-12-04')
    const mine = occurrence('m1', VIEWER, '2026-12-04')

    const filtered = filterOccurrencesByCreator(
      new Map([['2026-12-04', [first, mine, second]]]),
      'partner',
      VIEWER,
      PARTNER,
    )

    expect(filtered.get('2026-12-04')?.map((item) => item.event.id)).toEqual(['p1', 'p2'])
  })

  it('對方 id 未知 → 空 Map（不顯示別人的行程也不顯示全部）', () => {
    const byDate = new Map<string, readonly CalendarOccurrence[]>([
      ['2026-12-04', [occurrence('m', VIEWER, '2026-12-04')]],
    ])
    expect(filterOccurrencesByCreator(byDate, 'partner', VIEWER, null).size).toBe(0)
    expect(filterOccurrencesByCreator(byDate, 'me', null, PARTNER).size).toBe(0)
  })

  it('沒有符合的事件 → 空 Map', () => {
    const byDate = new Map<string, readonly CalendarOccurrence[]>([
      ['2026-12-04', [occurrence('p', PARTNER, '2026-12-04')]],
    ])
    expect(filterOccurrencesByCreator(byDate, 'me', VIEWER, PARTNER).size).toBe(0)
  })
})
