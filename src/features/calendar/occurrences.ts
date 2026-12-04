import {
  dateKeyToDayNumber,
  dayNumberToDateKey,
  expandOccurrences,
} from '../../lib/recurrence'
import type { CalendarEvent, EventException } from '../../data/repos/types'
import type { CalendarOccurrence, CalendarRange } from './types'

/**
 * 事件展開（PROJECT.md §4.1「一鍵重複」、§8 架構紀律）。
 *
 * CalendarEventRepo.listBetween 只回傳「可能重疊」的事件（含整個系列），
 * 這裡負責把系列展開成「日期 → 當天所有發生」，並排除被取消的單次發生。
 * 純函式，不碰資料存取，方便單元測試。
 */

export function cancelledOccurrenceKey(eventId: string, occurrenceDate: string): string {
  return `${eventId}@${occurrenceDate}`
}

/**
 * 單一事件在範圍內會出現在哪幾天（升序、不重複）。
 *
 * 假設（資料模型未明文，已回報給 lead）：
 * - 重複事件的每次發生只佔「發生日」一天；`endsOn` 視為非重複事件的絕對結束日。
 *   若要讓重複事件跨多天，資料模型需要改成「持續天數」，不能沿用絕對 endsOn。
 * - 已軟刪除（deletedAt 非 null）的事件一律不顯示。
 */
export function occurrenceDatesOfEvent(
  event: CalendarEvent,
  range: CalendarRange,
): readonly string[] {
  if (event.deletedAt !== null) return []

  if (event.recurrence !== null) {
    return expandOccurrences({
      startDate: event.startsOn,
      rule: event.recurrence,
      rangeStart: range.start,
      rangeEnd: range.end,
    })
  }

  const firstDay = dateKeyToDayNumber(event.startsOn)
  const lastDay = event.endsOn === null ? firstDay : dateKeyToDayNumber(event.endsOn)
  if (lastDay < firstDay) return []

  const from = Math.max(firstDay, dateKeyToDayNumber(range.start))
  const to = Math.min(lastDay, dateKeyToDayNumber(range.end))
  if (to < from) return []

  const days: string[] = []
  for (let day = from; day <= to; day += 1) {
    days.push(dayNumberToDateKey(day))
  }
  return days
}

/** 當天列表的排序：全日事件優先，再依開始時間，最後依標題。 */
export function compareOccurrences(a: CalendarOccurrence, b: CalendarOccurrence): number {
  const aAllDay = a.event.allDay || a.event.startsAt === null
  const bAllDay = b.event.allDay || b.event.startsAt === null
  if (aAllDay !== bAllDay) return aAllDay ? -1 : 1

  const aStart = a.event.startsAt ?? ''
  const bStart = b.event.startsAt ?? ''
  if (aStart !== bStart) return aStart < bStart ? -1 : 1

  if (a.event.title === b.event.title) return 0
  return a.event.title < b.event.title ? -1 : 1
}

/**
 * 把一批事件展開成「日期 → 發生列表」，並排除取消的單次發生。
 *
 * @param events repo 回傳的事件（含重複系列）
 * @param cancelled repo 回傳的取消紀錄（EventException）
 * @param range 查詢與展開的日期範圍（含頭含尾）
 */
export function buildOccurrencesByDate(
  events: readonly CalendarEvent[],
  cancelled: readonly EventException[],
  range: CalendarRange,
): ReadonlyMap<string, readonly CalendarOccurrence[]> {
  const cancelledKeys = new Set<string>()
  for (const exception of cancelled) {
    if (exception.kind === 'cancelled') {
      cancelledKeys.add(cancelledOccurrenceKey(exception.eventId, exception.occurrenceDate))
    }
  }

  const buckets = new Map<string, CalendarOccurrence[]>()

  for (const event of events) {
    for (const occurrenceDate of occurrenceDatesOfEvent(event, range)) {
      if (cancelledKeys.has(cancelledOccurrenceKey(event.id, occurrenceDate))) continue

      const occurrence: CalendarOccurrence = { event, occurrenceDate }
      const bucket = buckets.get(occurrenceDate)
      if (bucket === undefined) {
        buckets.set(occurrenceDate, [occurrence])
      } else {
        bucket.push(occurrence)
      }
    }
  }

  for (const bucket of buckets.values()) {
    bucket.sort(compareOccurrences)
  }

  return buckets
}
