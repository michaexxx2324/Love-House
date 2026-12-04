import type { Todo } from '../../data/repos/types'

/**
 * 待辦清單的分組與顯示（PROJECT.md §4.3）。
 *
 * 為什麼是純函式：
 * - 「今天」是唯一的變動輸入，傳進來才可測；
 * - 分組規則（逾期／今日／本週／之後／未定日期）改一次就只改這裡；
 * - 資料庫只存 due_on，不判斷今天，避免兩部裝置時區不同時看到不同分組。
 *
 * 日期字串一律是 YYYY-MM-DD（date 型別），用 UTC 毫秒做天數運算：
 * 不碰本地時區的 DST，兩地也不會因夏令時間差一小時而算錯一天。
 */

const DAY_MS = 86_400_000

/** 分組順序與標題（畫面直接照這個順序渲染）。 */
export type TodoBucket = 'overdue' | 'today' | 'week' | 'later' | 'undated' | 'done'

export const TODO_BUCKET_ORDER: readonly TodoBucket[] = [
  'overdue',
  'today',
  'week',
  'later',
  'undated',
  'done',
]

export const TODO_BUCKET_TITLES: Readonly<Record<TodoBucket, string>> = {
  overdue: '逾期',
  today: '今日',
  week: '本週',
  later: '之後',
  undated: '未定日期',
  done: '已完成',
}

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const

// ---------------------------------------------------------------------------
// 日期基本運算（全是純函式，輸入輸出都是 YYYY-MM-DD）
// ---------------------------------------------------------------------------

interface DateParts {
  readonly year: number
  readonly month: number
  readonly day: number
}

function parseDateKey(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (month < 1 || month > 12 || day < 1 || day > 31) return null

  // 用 round-trip 擋掉 2026-02-30 這類「格式對但不存在」的日期。
  const utc = Date.UTC(year, month - 1, day)
  const back = new Date(utc)
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

/** 是否為真實存在的 YYYY-MM-DD。 */
export function isValidDateKey(value: string): boolean {
  return parseDateKey(value) !== null
}

/** 日期 → 自 1970-01-01 起的天數（UTC），用於相加與相減。 */
export function dayNumberOf(dateKey: string): number {
  const parts = parseDateKey(dateKey)
  if (!parts) throw new Error(`不是有效的日期：${dateKey}`)
  return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS
}

/** 天數 → YYYY-MM-DD。 */
export function dateKeyOfDayNumber(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS)
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDays(dateKey: string, days: number): string {
  return dateKeyOfDayNumber(dayNumberOf(dateKey) + days)
}

/** 本機的今天（顯示用；測試一律傳入固定的 todayKey）。 */
export function todayDateKey(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0')
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 該日期所屬那一週的星期一（日曆月視圖也是週一開頭）。 */
export function startOfWeekKey(dateKey: string): string {
  const dayNumber = dayNumberOf(dateKey)
  // getUTCDay：0=週日 … 6=週六；換算成「距星期一幾天」。
  const weekday = new Date(dayNumber * DAY_MS).getUTCDay()
  const offset = (weekday + 6) % 7
  return dateKeyOfDayNumber(dayNumber - offset)
}

/** 該日期所屬那一週的星期日（本週最後一天）。 */
export function endOfWeekKey(dateKey: string): string {
  return addDays(startOfWeekKey(dateKey), 6)
}

// ---------------------------------------------------------------------------
// 分組
// ---------------------------------------------------------------------------

export interface TodoGroup {
  readonly bucket: TodoBucket
  readonly title: string
  readonly todos: readonly Todo[]
}

/**
 * 一筆待辦屬於哪一組。
 *
 * - 已完成（doneAt 有值）→ done，與到期日無關。
 * - 沒有到期日 → undated。
 * - 到期日早於今天 → overdue（含昨天）。
 * - 到期日＝今天 → today。
 * - 到期日在本週日（含）之前 → week。
 * - 其餘 → later。
 *
 * 不做「逾期但已勾選」這種組合：完成就是完成，避免同一筆出現在兩個區塊。
 */
export function bucketOf(todo: Todo, todayKey: string): TodoBucket {
  if (todo.doneAt !== null) return 'done'

  if (todo.dueOn === null) return 'undated'
  if (!isValidDateKey(todo.dueOn)) return 'undated'

  const dueDay = dayNumberOf(todo.dueOn)
  const todayDay = dayNumberOf(todayKey)

  if (dueDay < todayDay) return 'overdue'
  if (dueDay === todayDay) return 'today'
  if (dueDay <= dayNumberOf(endOfWeekKey(todayKey))) return 'week'
  return 'later'
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** 未完成：到期日由近到遠（沒有到期日排最後），同日再依建立時間。 */
function compareOpen(a: Todo, b: Todo): number {
  const dueA = a.dueOn !== null && isValidDateKey(a.dueOn) ? dayNumberOf(a.dueOn) : null
  const dueB = b.dueOn !== null && isValidDateKey(b.dueOn) ? dayNumberOf(b.dueOn) : null

  if (dueA !== null && dueB === null) return -1
  if (dueA === null && dueB !== null) return 1
  if (dueA !== null && dueB !== null && dueA !== dueB) return dueA - dueB

  return compareStrings(a.createdAt, b.createdAt) || compareStrings(a.id, b.id)
}

/** 已完成：最近完成的排最前面。 */
function compareDone(a: Todo, b: Todo): number {
  const doneA = a.doneAt ?? ''
  const doneB = b.doneAt ?? ''
  if (doneA !== doneB) return doneA < doneB ? 1 : -1
  return compareStrings(a.createdAt, b.createdAt) || compareStrings(a.id, b.id)
}

/**
 * 依組別排好，只回傳非空的組；順序固定為
 * 逾期 → 今日 → 本週 → 之後 → 未定日期 → 已完成。
 */
export function groupTodos(todos: readonly Todo[], todayKey: string): readonly TodoGroup[] {
  const buckets = new Map<TodoBucket, Todo[]>()
  for (const todo of todos) {
    const bucket = bucketOf(todo, todayKey)
    const list = buckets.get(bucket)
    if (list) list.push(todo)
    else buckets.set(bucket, [todo])
  }

  const groups: TodoGroup[] = []
  for (const bucket of TODO_BUCKET_ORDER) {
    const list = buckets.get(bucket)
    if (!list || list.length === 0) continue
    list.sort(bucket === 'done' ? compareDone : compareOpen)
    groups.push({ bucket, title: TODO_BUCKET_TITLES[bucket], todos: list })
  }
  return groups
}

// ---------------------------------------------------------------------------
// 顯示用文字（測試涵蓋跨年與逾期）
// ---------------------------------------------------------------------------

/**
 * 到期日的短標籤：
 *   逾期 N 日｜今日｜明日｜週五｜12月20日｜2027年1月3日（不同年份才帶年份）
 * 沒有到期日回 null（畫面不顯示到期標籤）。
 */
export function formatDueLabel(dueOn: string | null, todayKey: string): string | null {
  if (dueOn === null || !isValidDateKey(dueOn)) return null

  const dueDay = dayNumberOf(dueOn)
  const todayDay = dayNumberOf(todayKey)
  const diff = dueDay - todayDay

  if (diff < 0) return `逾期 ${-diff} 日`
  if (diff === 0) return '今日'
  if (diff === 1) return '明日'
  if (diff <= 6) {
    const weekday = new Date(dueDay * DAY_MS).getUTCDay()
    return `週${WEEKDAY_LABELS[weekday]}`
  }

  const parts = parseDateKey(dueOn)
  if (!parts) return null
  if (parts.year !== parseDateKey(todayKey)?.year) {
    return `${parts.year}年${parts.month}月${parts.day}日`
  }
  return `${parts.month}月${parts.day}日`
}

/** 完成時間的短標籤（本機時區）：12月3日。無法解析回 null。 */
export function formatDoneLabel(doneAt: string | null): string | null {
  if (doneAt === null) return null
  const date = new Date(doneAt)
  if (Number.isNaN(date.getTime())) return null
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/** 未完成的數量（給標題與「已完成」收合區塊顯示）。 */
export function countOpen(todos: readonly Todo[]): number {
  return todos.filter((todo) => todo.doneAt === null).length
}
