import { dateKeyToDayNumber, expandOccurrences, isDateKey } from '../../lib/recurrence'
import type { CalendarEvent, NewCalendarEvent, Recurrence } from '../../data/repos/types'
import type { EventDraft, EventDraftErrors, EventDraftResult } from './types'

/**
 * 事件表單的驗證（PROJECT.md §4.1：手動輸入要驗證格式，不可靜默變成錯誤日期）。
 *
 * 只有純字串 → 值的轉換，不碰 React；錯誤訊息一律繁體中文，
 * 由 EventForm 顯示在對應欄位下方，不靜默失敗。
 */

const TIME_INPUT = /^(\d{1,2}):(\d{2})$/

const DATE_FORMAT_ERROR = '請輸入有效日期（YYYY-MM-DD，例：2026-12-03）'
const TIME_FORMAT_ERROR = '請輸入有效時間（HH:MM，例：09:30）'

/** 有效日期字串才回傳，否則 null。 */
export function parseDateInput(raw: string): string | null {
  const trimmed = raw.trim()
  return isDateKey(trimmed) ? trimmed : null
}

/** 接受 9:30 或 09:30，一律正規化成 HH:MM；不合法回傳 null。 */
export function normaliseTimeInput(raw: string): string | null {
  const match = TIME_INPUT.exec(raw.trim())
  if (match === null) return null

  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 正整數（>=1）才回傳，否則 null。 */
export function parsePositiveIntegerInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null

  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < 1) return null

  return value
}

function emptyDraftErrors(): EventDraftErrors {
  return {}
}

/**
 * 把表單草稿驗證成 repo 需要的 NewCalendarEvent。
 *
 * 規則：
 * - 標題必填；起始日期必填且可解析
 * - 起始時間留空 = 全日；填了就要是 HH:MM
 * - 結束日期留空 = 與起始同日；不可早於起始日
 * - 同一天時，結束時間必須晚於起始時間
 * - 重複間隔 >= 1；每週至少選一天；終止方式三選一並驗證該欄位
 */
export function validateEventDraft(draft: EventDraft): EventDraftResult {
  const errors = emptyDraftErrors()

  const title = draft.title.trim()
  if (title.length === 0) {
    errors.title = '請填寫標題'
  }

  const startsOnRaw = draft.startsOn.trim()
  const startsOn = parseDateInput(startsOnRaw)
  if (startsOnRaw.length === 0) {
    errors.startsOn = '請填寫起始日期'
  } else if (startsOn === null) {
    errors.startsOn = DATE_FORMAT_ERROR
  }

  const startsAtRaw = draft.startsAt.trim()
  const startsAt = startsAtRaw.length === 0 ? null : normaliseTimeInput(startsAtRaw)
  if (startsAtRaw.length > 0 && startsAt === null) {
    errors.startsAt = TIME_FORMAT_ERROR
  }
  const allDay = startsAtRaw.length === 0

  const endsOnRaw = draft.endsOn.trim()
  const endsOn = endsOnRaw.length === 0 ? null : parseDateInput(endsOnRaw)
  if (endsOnRaw.length > 0 && endsOn === null) {
    errors.endsOn = DATE_FORMAT_ERROR
  }

  const endsAtRaw = draft.endsAt.trim()
  const endsAt = endsAtRaw.length === 0 ? null : normaliseTimeInput(endsAtRaw)
  if (endsAtRaw.length > 0 && endsAt === null) {
    errors.endsAt = TIME_FORMAT_ERROR
  }

  if (allDay && endsAtRaw.length > 0) {
    errors.endsAt = '整日事件沒有結束時間；要設定時間請先填起始時間'
  } else if (endsAtRaw.length > 0 && endsOnRaw.length === 0) {
    errors.endsOn = '填了結束時間就要填結束日期'
  }

  if (startsOn !== null && endsOn !== null) {
    const startDay = dateKeyToDayNumber(startsOn)
    const endDay = dateKeyToDayNumber(endsOn)
    if (endDay < startDay) {
      errors.endsOn = '結束日期不可早於起始日期'
    } else if (
      startsAt !== null &&
      endsAt !== null &&
      startsOn === endsOn &&
      endsAt <= startsAt
    ) {
      errors.endsAt = '結束時間必須晚於起始時間'
    }
  }

  let recurrence: Recurrence | null = null

  if (draft.recurrence !== 'none') {
    const interval = parsePositiveIntegerInput(draft.interval)
    if (interval === null) {
      errors.interval = '間隔必須是 1 或以上的整數'
    }

    if (draft.recurrence === 'weekly' && draft.byWeekday.length === 0) {
      errors.byWeekday = '每週重複至少要選一天'
    }

    let until: string | null = null
    let count: number | null = null

    if (draft.endMode === 'until') {
      until = parseDateInput(draft.until)
      if (until === null) {
        errors.until = DATE_FORMAT_ERROR
      } else if (startsOn !== null && dateKeyToDayNumber(until) < dateKeyToDayNumber(startsOn)) {
        errors.until = '結束日期不可早於起始日期'
      }
    } else if (draft.endMode === 'count') {
      count = parsePositiveIntegerInput(draft.count)
      if (count === null) {
        errors.count = '次數必須是 1 或以上的整數'
      }
    }

    if (interval !== null) {
      recurrence = {
        freq: draft.recurrence,
        interval,
        ...(draft.recurrence === 'weekly'
          ? { byWeekday: [...new Set(draft.byWeekday)].sort((a, b) => a - b) }
          : {}),
        until,
        count,
      }
    }

    // 每週＋指定結束日期：先確認至少會發生一次，
    // 免得儲存了一個永遠不顯示的系列（使用者會以為沒存到）。
    if (
      recurrence !== null &&
      until !== null &&
      startsOn !== null &&
      errors.byWeekday === undefined &&
      errors.until === undefined
    ) {
      const first = expandOccurrences({
        startDate: startsOn,
        rule: recurrence,
        rangeStart: startsOn,
        rangeEnd: until,
        maxOccurrences: 1,
      })
      if (first.length === 0) {
        errors.until = '這個重複設定在結束日期前不會發生任何一次，請調整星期或結束日期'
      }
    }
  }

  if (startsOn === null) {
    return {
      ok: false,
      errors: errors.startsOn === undefined ? { ...errors, startsOn: DATE_FORMAT_ERROR } : errors,
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  const notes = draft.notes.trim()

  const input: NewCalendarEvent = {
    title,
    notes: notes.length === 0 ? null : notes,
    startsOn,
    startsAt,
    endsOn: endsOn !== null && endsOn !== startsOn ? endsOn : null,
    endsAt: allDay ? null : endsAt,
    allDay,
    recurrence,
  }

  return { ok: true, input }
}

/** 新增事件時的空白草稿，日期預填被點選的那一天。 */
export function emptyDraft(dateKey: string): EventDraft {
  return {
    title: '',
    notes: '',
    startsOn: dateKey,
    startsAt: '',
    endsOn: '',
    endsAt: '',
    recurrence: 'none',
    interval: '1',
    byWeekday: [],
    endMode: 'never',
    until: '',
    count: '',
  }
}

/** 編輯事件時把既有資料倒回表單。 */
export function draftFromEvent(event: CalendarEvent): EventDraft {
  const recurrence = event.recurrence

  let endMode: EventDraft['endMode'] = 'never'
  if (recurrence !== null) {
    if (recurrence.until != null) {
      endMode = 'until'
    } else if (recurrence.count != null) {
      endMode = 'count'
    }
  }

  return {
    title: event.title,
    notes: event.notes ?? '',
    startsOn: event.startsOn,
    startsAt: event.startsAt ?? '',
    endsOn: event.endsOn ?? '',
    endsAt: event.endsAt ?? '',
    recurrence: recurrence?.freq ?? 'none',
    interval: String(recurrence?.interval ?? 1),
    byWeekday: recurrence?.byWeekday === undefined ? [] : [...recurrence.byWeekday],
    endMode,
    until: recurrence?.until ?? '',
    count: recurrence?.count == null ? '' : String(recurrence.count),
  }
}
