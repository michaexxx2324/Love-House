import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../../data/repos/types'
import {
  formatDayHeading,
  formatEventCount,
  formatFullDate,
  formatMonthTitle,
  formatOccurrenceTime,
  notesSummary,
  todayDateKey,
  weekdayHeaderLabels,
} from './format'
import type { CalendarOccurrence } from './types'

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

function occurrence(event: CalendarEvent, occurrenceDate: string): CalendarOccurrence {
  return { event, occurrenceDate }
}

describe('日期標題', () => {
  it('月份標題', () => {
    expect(formatMonthTitle(2026, 11)).toBe('2026 年 12 月')
  })

  it('週幾標題列從週一輪轉', () => {
    expect(weekdayHeaderLabels(1)).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(weekdayHeaderLabels(0)).toEqual(['日', '一', '二', '三', '四', '五', '六'])
  })

  it('單日與完整日期', () => {
    expect(formatDayHeading('2026-12-03')).toBe('12 月 3 日（週四）')
    expect(formatFullDate('2026-12-03')).toBe('2026 年 12 月 3 日（週四）')
  })

  it('事件數量文字', () => {
    expect(formatEventCount(0)).toBe('沒有行程')
    expect(formatEventCount(3)).toBe('3 個行程')
  })

  it('todayDateKey 用裝置本地日期', () => {
    expect(todayDateKey(new Date(2026, 11, 3, 12, 0, 0))).toBe('2026-12-03')
    expect(todayDateKey(new Date(2026, 0, 1, 0, 0, 0))).toBe('2026-01-01')
  })
})

describe('formatOccurrenceTime', () => {
  it('全日事件', () => {
    expect(formatOccurrenceTime(occurrence(makeEvent(), '2026-12-03'))).toBe('全日')
  })

  it('單日有開始時間、無結束時間', () => {
    const event = makeEvent({ allDay: false, startsAt: '09:00' })
    expect(formatOccurrenceTime(occurrence(event, '2026-12-03'))).toBe('09:00')
  })

  it('同一天顯示起訖時間', () => {
    const event = makeEvent({
      allDay: false,
      startsAt: '09:00',
      endsAt: '11:00',
      endsOn: '2026-12-03',
    })
    expect(formatOccurrenceTime(occurrence(event, '2026-12-03'))).toBe('09:00–11:00')
  })

  it('跨日事件在最後一天顯示「至」', () => {
    const event = makeEvent({
      allDay: false,
      startsOn: '2026-12-01',
      startsAt: '09:00',
      endsOn: '2026-12-03',
      endsAt: '18:00',
    })
    expect(formatOccurrenceTime(occurrence(event, '2026-12-03'))).toBe('至 18:00')
  })

  it('跨日事件的中間日顯示「續」', () => {
    const event = makeEvent({
      allDay: false,
      startsOn: '2026-12-01',
      startsAt: '09:00',
      endsOn: '2026-12-03',
    })
    expect(formatOccurrenceTime(occurrence(event, '2026-12-02'))).toBe('續')
  })
})

describe('notesSummary', () => {
  it('空內容回傳 null', () => {
    expect(notesSummary(null)).toBeNull()
    expect(notesSummary('   ')).toBeNull()
  })

  it('換行壓成一行', () => {
    expect(notesSummary('第一行\n第二行')).toBe('第一行 第二行')
  })

  it('過長截斷並加省略號', () => {
    expect(notesSummary('abcdefghij', 5)).toBe('abcde…')
    expect(notesSummary('abc', 5)).toBe('abc')
  })
})
