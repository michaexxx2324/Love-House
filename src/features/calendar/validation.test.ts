import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../../data/repos/types'
import type { EventDraft } from './types'
import {
  draftFromEvent,
  emptyDraft,
  normaliseTimeInput,
  parseDateInput,
  parsePositiveIntegerInput,
  validateEventDraft,
} from './validation'

const DATE = '2026-12-03'

function draft(overrides: Partial<EventDraft> = {}): EventDraft {
  return { ...emptyDraft(DATE), title: '看電影', ...overrides }
}

function expectOk(result: ReturnType<typeof validateEventDraft>) {
  if (!result.ok) {
    throw new Error(`預期驗證通過，但收到錯誤：${JSON.stringify(result.errors)}`)
  }
  return result.input
}

function expectErrors(result: ReturnType<typeof validateEventDraft>) {
  if (result.ok) {
    throw new Error('預期驗證失敗，但卻通過了')
  }
  return result.errors
}

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'event-1',
    coupleId: 'couple-1',
    ownerId: 'user-1',
    title: '看電影',
    notes: null,
    startsOn: DATE,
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

describe('輸入解析', () => {
  it('日期必須是有效的 YYYY-MM-DD', () => {
    expect(parseDateInput('2026-12-03')).toBe('2026-12-03')
    expect(parseDateInput(' 2026-12-03 ')).toBe('2026-12-03')
    expect(parseDateInput('2026-02-30')).toBeNull()
    expect(parseDateInput('2026-2-3')).toBeNull()
  })

  it('時間接受 9:05 並補零，超出範圍不合法', () => {
    expect(normaliseTimeInput('9:05')).toBe('09:05')
    expect(normaliseTimeInput('09:05')).toBe('09:05')
    expect(normaliseTimeInput('23:59')).toBe('23:59')
    expect(normaliseTimeInput('24:00')).toBeNull()
    expect(normaliseTimeInput('12:60')).toBeNull()
    expect(normaliseTimeInput('1230')).toBeNull()
  })

  it('正整數解析', () => {
    expect(parsePositiveIntegerInput('1')).toBe(1)
    expect(parsePositiveIntegerInput('12')).toBe(12)
    expect(parsePositiveIntegerInput('0')).toBeNull()
    expect(parsePositiveIntegerInput('1.5')).toBeNull()
    expect(parsePositiveIntegerInput('')).toBeNull()
  })
})

describe('validateEventDraft', () => {
  it('最小必填：標題＋日期 → 全日、單日、不重複', () => {
    const input = expectOk(validateEventDraft(draft()))

    expect(input).toEqual({
      title: '看電影',
      notes: null,
      startsOn: DATE,
      startsAt: null,
      endsOn: null,
      endsAt: null,
      allDay: true,
      recurrence: null,
    })
  })

  it('標題空白與日期無效會回中文錯誤', () => {
    const errors = expectErrors(validateEventDraft(draft({ title: '   ', startsOn: '2026-02-30' })))
    expect(errors.title).toBe('請填寫標題')
    expect(errors.startsOn).toContain('請輸入有效日期')
  })

  it('時間格式錯誤會顯示錯誤，不靜默', () => {
    const errors = expectErrors(validateEventDraft(draft({ startsAt: '25:00' })))
    expect(errors.startsAt).toContain('請輸入有效時間')
  })

  it('整日事件不能有結束時間', () => {
    const errors = expectErrors(validateEventDraft(draft({ endsAt: '11:00' })))
    expect(errors.endsAt).toContain('整日事件沒有結束時間')
  })

  it('有結束時間就必須有結束日期', () => {
    const errors = expectErrors(validateEventDraft(draft({ startsAt: '09:00', endsAt: '11:00' })))
    expect(errors.endsOn).toBe('填了結束時間就要填結束日期')
  })

  it('結束日期不可早於起始日期', () => {
    const errors = expectErrors(validateEventDraft(draft({ endsOn: '2026-12-02' })))
    expect(errors.endsOn).toBe('結束日期不可早於起始日期')
  })

  it('同一天結束時間必須晚於起始時間', () => {
    const errors = expectErrors(
      validateEventDraft(
        draft({ startsAt: '12:00', endsAt: '11:00', endsOn: '2026-12-03' }),
      ),
    )
    expect(errors.endsAt).toBe('結束時間必須晚於起始時間')
  })

  it('跨日事件保留結束日期', () => {
    const input = expectOk(
      validateEventDraft(
        draft({ startsAt: '09:00', endsOn: '2026-12-05', endsAt: '18:00' }),
      ),
    )

    expect(input.allDay).toBe(false)
    expect(input.startsAt).toBe('09:00')
    expect(input.endsOn).toBe('2026-12-05')
    expect(input.endsAt).toBe('18:00')
  })

  it('結束日期與起始同日時正規化成 null', () => {
    const input = expectOk(validateEventDraft(draft({ endsOn: '2026-12-03' })))
    expect(input.endsOn).toBeNull()
  })

  it('備註會 trim，空白變成 null', () => {
    expect(expectOk(validateEventDraft(draft({ notes: '  第一行\n第二行  ' }))).notes).toBe(
      '第一行\n第二行',
    )
    expect(expectOk(validateEventDraft(draft({ notes: '   ' }))).notes).toBeNull()
  })

  it('每週重複至少要選一天', () => {
    const errors = expectErrors(
      validateEventDraft(draft({ recurrence: 'weekly', interval: '1', byWeekday: [] })),
    )
    expect(errors.byWeekday).toBe('每週重複至少要選一天')
  })

  it('每週多天與指定結束日期 → 產生正確規則', () => {
    const input = expectOk(
      validateEventDraft(
        draft({
          recurrence: 'weekly',
          interval: '2',
          byWeekday: [3, 1],
          endMode: 'until',
          until: '2027-01-31',
        }),
      ),
    )

    expect(input.recurrence).toEqual({
      freq: 'weekly',
      interval: 2,
      byWeekday: [1, 3],
      until: '2027-01-31',
      count: null,
    })
  })

  it('間隔 0 與次數 0 都不合法', () => {
    expect(
      expectErrors(validateEventDraft(draft({ recurrence: 'daily', interval: '0' }))).interval,
    ).toBe('間隔必須是 1 或以上的整數')

    expect(
      expectErrors(
        validateEventDraft(
          draft({ recurrence: 'daily', interval: '1', endMode: 'count', count: '0' }),
        ),
      ).count,
    ).toBe('次數必須是 1 或以上的整數')
  })

  it('終止日期不可早於起始日期', () => {
    const errors = expectErrors(
      validateEventDraft(draft({ recurrence: 'daily', interval: '1', endMode: 'until', until: '2026-12-01' })),
    )
    expect(errors.until).toBe('結束日期不可早於起始日期')
  })

  it('重複規則在結束日期前不會發生任何一次時回錯', () => {
    // 2026-12-03 是週四，只選週五、且終止日就是週四 → 一次都不會發生
    const errors = expectErrors(
      validateEventDraft(
        draft({
          recurrence: 'weekly',
          interval: '1',
          byWeekday: [5],
          endMode: 'until',
          until: '2026-12-03',
        }),
      ),
    )
    expect(errors.until).toContain('不會發生任何一次')
  })

  it('不重複時忽略終止方式欄位', () => {
    const input = expectOk(validateEventDraft(draft({ endMode: 'until', until: '' })))
    expect(input.recurrence).toBeNull()
  })
})

describe('draftFromEvent', () => {
  it('把既有重複事件倒回表單後可再次驗證', () => {
    const event = makeEvent({
      startsOn: '2026-12-01',
      startsAt: '09:00',
      allDay: false,
      recurrence: { freq: 'weekly', interval: 2, byWeekday: [1, 3], count: 5 },
    })

    const restored = draftFromEvent(event)
    expect(restored.recurrence).toBe('weekly')
    expect(restored.endMode).toBe('count')
    expect(restored.byWeekday).toEqual([1, 3])

    const input = expectOk(validateEventDraft(restored))
    expect(input.recurrence).toEqual({
      freq: 'weekly',
      interval: 2,
      byWeekday: [1, 3],
      until: null,
      count: 5,
    })
  })

  it('無限重複的終止方式為永不', () => {
    const restored = draftFromEvent(makeEvent({ recurrence: { freq: 'monthly', interval: 1 } }))
    expect(restored.endMode).toBe('never')
  })
})
