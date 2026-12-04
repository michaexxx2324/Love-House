import { describe, expect, it } from 'vitest'

import type { CalendarEvent, EventException } from '../../data/repos/types'
import {
  buildOccurrencesByDate,
  compareOccurrences,
  occurrenceDatesOfEvent,
} from './occurrences'
import type { CalendarRange } from './types'

const DECEMBER: CalendarRange = { start: '2026-12-01', end: '2026-12-31' }

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'event-1',
    coupleId: 'couple-1',
    ownerId: 'user-1',
    title: '看電影',
    notes: null,
    startsOn: '2026-12-03',
    startsAt: null,
    endsOn: null,
    endsAt: null,
    allDay: true,
    recurrence: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    deletedAt: null,
    ...overrides,
  }
}

function cancelled(eventId: string, occurrenceDate: string): EventException {
  return { id: `exception-${eventId}-${occurrenceDate}`, eventId, occurrenceDate, kind: 'cancelled' }
}

describe('occurrenceDatesOfEvent', () => {
  it('單日事件只出現在那天', () => {
    expect(occurrenceDatesOfEvent(makeEvent(), DECEMBER)).toEqual(['2026-12-03'])
  })

  it('跨日事件涵蓋每一天，並被查詢範圍裁切', () => {
    const event = makeEvent({ startsOn: '2026-12-30', endsOn: '2027-01-02' })
    expect(occurrenceDatesOfEvent(event, DECEMBER)).toEqual(['2026-12-30', '2026-12-31'])
  })

  it('重複系列即使開始日在範圍之前也會展開', () => {
    const event = makeEvent({
      startsOn: '2026-11-02',
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [1] },
    })

    // 2026-12 的週一：7、14、21、28
    expect(occurrenceDatesOfEvent(event, DECEMBER)).toEqual([
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
    ])
  })

  it('已軟刪除的事件不顯示', () => {
    expect(
      occurrenceDatesOfEvent(makeEvent({ deletedAt: '2026-12-02T00:00:00.000Z' }), DECEMBER),
    ).toEqual([])
  })

  it('範圍外的事件不顯示', () => {
    expect(occurrenceDatesOfEvent(makeEvent({ startsOn: '2027-01-05' }), DECEMBER)).toEqual([])
  })
})

describe('buildOccurrencesByDate', () => {
  it('排除被取消的單次發生', () => {
    const event = makeEvent()
    const grouped = buildOccurrencesByDate([event], [cancelled(event.id, '2026-12-03')], DECEMBER)

    expect(grouped.size).toBe(0)
  })

  it('取消紀錄只影響指定事件與指定日期', () => {
    const event = makeEvent()
    const other = makeEvent({ id: 'event-2', startsOn: '2026-12-04' })

    const grouped = buildOccurrencesByDate(
      [event, other],
      [cancelled(event.id, '2026-12-03')],
      DECEMBER,
    )

    expect(grouped.has('2026-12-03')).toBe(false)
    expect(grouped.get('2026-12-04')?.map((item) => item.event.id)).toEqual(['event-2'])
  })

  it('同日列表排序：全日優先，再依開始時間', () => {
    const allDay = makeEvent({ id: 'a', title: '全日活動' })
    const morning = makeEvent({
      id: 'b',
      title: '早上會議',
      startsAt: '09:00',
      allDay: false,
    })
    const afternoon = makeEvent({
      id: 'c',
      title: '下午茶',
      startsAt: '15:30',
      allDay: false,
    })

    const grouped = buildOccurrencesByDate([afternoon, allDay, morning], [], DECEMBER)
    const day = grouped.get('2026-12-03') ?? []

    expect(day.map((item) => item.event.id)).toEqual(['a', 'b', 'c'])
    expect(compareOccurrences(day[0], day[1])).toBeLessThan(0)
  })
})
