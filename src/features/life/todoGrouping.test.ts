import { describe, expect, it } from 'vitest'

import type { Todo } from '../../data/repos/types'
import {
  addDays,
  bucketOf,
  countOpen,
  dateKeyOfDayNumber,
  dayNumberOf,
  endOfWeekKey,
  formatDoneLabel,
  formatDueLabel,
  groupTodos,
  isValidDateKey,
  startOfWeekKey,
  todayDateKey,
} from './todoGrouping'

/** 固定「今天」：2026-12-04 是星期五，那一週是 11-30（一）～12-06（日）。 */
const TODAY = '2026-12-04'

function todo(overrides: Partial<Todo> & { readonly id: string }): Todo {
  const { id, ...rest } = overrides
  return {
    id,
    coupleId: 'couple',
    ownerId: 'me',
    title: `待辦 ${id}`,
    notes: null,
    assigneeUserId: null,
    dueOn: null,
    doneAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    deletedAt: null,
    ...rest,
  }
}

describe('日期基本運算', () => {
  it('startOfWeekKey 以星期一為一週開始', () => {
    expect(startOfWeekKey('2026-12-04')).toBe('2026-11-30') // 週五
    expect(startOfWeekKey('2026-11-30')).toBe('2026-11-30') // 週一
    expect(startOfWeekKey('2026-12-06')).toBe('2026-11-30') // 週日
    expect(startOfWeekKey('2026-12-07')).toBe('2026-12-07') // 下週一
  })

  it('startOfWeekKey 可跨月與跨年', () => {
    expect(startOfWeekKey('2026-01-01')).toBe('2025-12-29')
    expect(startOfWeekKey('2025-12-31')).toBe('2025-12-29')
  })

  it('endOfWeekKey 是同一週的星期日', () => {
    expect(endOfWeekKey(TODAY)).toBe('2026-12-06')
    expect(endOfWeekKey('2026-12-06')).toBe('2026-12-06')
  })

  it('dayNumber / dateKeyOfDayNumber 可互相還原，並支援閏年與跨年', () => {
    for (const key of ['2024-02-29', '2025-12-31', '2026-01-01', '2026-12-04']) {
      expect(dateKeyOfDayNumber(dayNumberOf(key))).toBe(key)
    }
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })

  it('isValidDateKey 擋掉格式對但不存在、或格式錯的日期', () => {
    expect(isValidDateKey('2026-12-04')).toBe(true)
    expect(isValidDateKey('2024-02-29')).toBe(true)
    expect(isValidDateKey('2026-02-30')).toBe(false)
    expect(isValidDateKey('2025-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-1-1')).toBe(false)
    expect(isValidDateKey('')).toBe(false)
  })

  it('todayDateKey 用本機日期（以固定時間驗證）', () => {
    expect(todayDateKey(new Date(2026, 11, 4, 23, 30))).toBe('2026-12-04')
    expect(todayDateKey(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01')
  })
})

describe('bucketOf', () => {
  it('完成的待辦一律在 done，與到期日無關', () => {
    expect(bucketOf(todo({ id: 'a', dueOn: '2026-12-01', doneAt: '2026-12-02T00:00:00Z' }), TODAY)).toBe(
      'done',
    )
  })

  it('沒有到期日或日期無效 → undated', () => {
    expect(bucketOf(todo({ id: 'a' }), TODAY)).toBe('undated')
    expect(bucketOf(todo({ id: 'b', dueOn: '2026-02-30' }), TODAY)).toBe('undated')
  })

  it('逾期／今日／本週／之後的邊界', () => {
    expect(bucketOf(todo({ id: 'a', dueOn: '2026-12-03' }), TODAY)).toBe('overdue')
    expect(bucketOf(todo({ id: 'b', dueOn: TODAY }), TODAY)).toBe('today')
    expect(bucketOf(todo({ id: 'c', dueOn: '2026-12-05' }), TODAY)).toBe('week')
    expect(bucketOf(todo({ id: 'd', dueOn: '2026-12-06' }), TODAY)).toBe('week') // 週日仍算本週
    expect(bucketOf(todo({ id: 'e', dueOn: '2026-12-07' }), TODAY)).toBe('later') // 下週一
  })

  it('星期日當天：本週只剩今天，之後的日子算 later', () => {
    expect(bucketOf(todo({ id: 'a', dueOn: '2026-12-07' }), '2026-12-06')).toBe('later')
  })
})

describe('groupTodos', () => {
  it('依固定順序分組，略過空組', () => {
    const todos = [
      todo({ id: 'later', dueOn: '2027-01-10' }),
      todo({ id: 'today', dueOn: TODAY }),
      todo({ id: 'overdue', dueOn: '2026-11-20' }),
      todo({ id: 'undated' }),
      todo({ id: 'week', dueOn: '2026-12-06' }),
      todo({ id: 'done', doneAt: '2026-12-03T10:00:00Z' }),
    ]

    const groups = groupTodos(todos, TODAY)
    expect(groups.map((group) => group.bucket)).toEqual([
      'overdue',
      'today',
      'week',
      'later',
      'undated',
      'done',
    ])
    expect(groups.map((group) => group.title)).toEqual([
      '逾期',
      '今日',
      '本週',
      '之後',
      '未定日期',
      '已完成',
    ])
  })

  it('未完成的組：到期日由近到遠，同日期再依建立時間', () => {
    const groups = groupTodos(
      [
        todo({ id: 'b', dueOn: '2026-11-25' }),
        todo({ id: 'a', dueOn: '2026-11-20' }),
        todo({ id: 'c', dueOn: '2026-11-25', createdAt: '2026-11-30T00:00:00Z' }),
      ],
      TODAY,
    )
    expect(groups[0]?.todos.map((item) => item.id)).toEqual(['a', 'c', 'b'])
  })

  it('未定日期排在「之後」之後；已完成依完成時間新到舊', () => {
    const groups = groupTodos(
      [
        todo({ id: 'old-done', doneAt: '2026-11-01T10:00:00Z' }),
        todo({ id: 'new-done', doneAt: '2026-12-03T10:00:00Z' }),
        todo({ id: 'soon', dueOn: '2026-12-20' }),
        todo({ id: 'no-date' }),
      ],
      TODAY,
    )
    const order = groups.map((group) => group.bucket)
    expect(order).toEqual(['later', 'undated', 'done'])
    expect(groups[2]?.todos.map((item) => item.id)).toEqual(['new-done', 'old-done'])
  })

  it('空清單回傳空陣列', () => {
    expect(groupTodos([], TODAY)).toEqual([])
  })
})

describe('formatDueLabel', () => {
  it('逾期、今日、明日與本週內用星期', () => {
    expect(formatDueLabel('2026-12-01', TODAY)).toBe('逾期 3 日')
    expect(formatDueLabel(TODAY, TODAY)).toBe('今日')
    expect(formatDueLabel('2026-12-05', TODAY)).toBe('明日')
    expect(formatDueLabel('2026-12-06', TODAY)).toBe('週日')
  })

  it('超過一週顯示月日，不同年份才帶年份', () => {
    expect(formatDueLabel('2026-12-20', TODAY)).toBe('12月20日')
    expect(formatDueLabel('2027-01-03', TODAY)).toBe('2027年1月3日')
  })

  it('沒有到期日或日期無效 → null', () => {
    expect(formatDueLabel(null, TODAY)).toBeNull()
    expect(formatDueLabel('2026-02-30', TODAY)).toBeNull()
  })
})

describe('formatDoneLabel / countOpen', () => {
  it('完成時間用本機月日', () => {
    const local = new Date(2026, 11, 3, 9, 0)
    expect(formatDoneLabel(local.toISOString())).toBe('12月3日')
    expect(formatDoneLabel(null)).toBeNull()
    expect(formatDoneLabel('not-a-date')).toBeNull()
  })

  it('countOpen 只算未完成', () => {
    expect(
      countOpen([todo({ id: 'a' }), todo({ id: 'b', doneAt: '2026-12-03T10:00:00Z' })]),
    ).toBe(1)
  })
})
