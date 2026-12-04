import { supabase } from '../supabase'
import { ConflictError } from '../sync/version'
import type {
  CalendarEvent,
  CalendarEventRepo,
  EventException,
  NewCalendarEvent,
  Recurrence,
  RecurrenceFreq,
} from './types'

/**
 * 日曆事件 repository（PROJECT.md §4.1、§8 架構紀律 2）。
 *
 * 畫面只能經這層存取資料；UI 完全不知道資料庫是 snake_case。
 * 日曆是「兩人共享」（§4.2.8、Q26），所以這裡不做任何前端可見性過濾：
 * 看得到哪些列由 RLS 決定（§6.10）。
 *
 * 樂觀鎖（§6.2）：update / remove 都帶 version 條件；0 列受影響＝版本衝突，
 * 拋出 ConflictError（src/data/sync/version.ts），由上層決定覆蓋或保留。
 *
 * 錯誤處理：一律往上拋，不吞掉（呼叫方才能顯示「同步失敗」而不是空畫面）。
 */

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface CalendarEventRow {
  readonly id: string
  readonly couple_id: string
  readonly owner_id: string
  readonly title: string
  readonly notes: string | null
  readonly starts_on: string
  readonly starts_at: string | null
  readonly ends_on: string | null
  readonly ends_at: string | null
  readonly all_day: boolean
  readonly recurrence: unknown
  readonly version: number
  readonly deleted_at: string | null
  readonly created_at: string
  readonly updated_at: string
}

interface EventExceptionRow {
  readonly id: string
  readonly event_id: string
  readonly occurrence_date: string
  readonly kind: string
}

interface IdRow {
  readonly id: string
}

interface CoupleIdRow {
  readonly id: string
}

interface VersionRow {
  readonly version: number
}

interface EventCoupleRow {
  readonly couple_id: string
}

/** PostgREST / Postgres 回傳的 time 是 HH:MM:SS；契約是 HH:MM。 */
function toHhMm(value: string | null): string | null {
  if (value === null) return null
  return value.length >= 5 ? value.slice(0, 5) : value
}

// ---------------------------------------------------------------------------
// jsonb 重複規則 → 領域型別
// ---------------------------------------------------------------------------

const RECURRENCE_FREQUENCIES: readonly RecurrenceFreq[] = [
  'daily',
  'weekly',
  'monthly',
  'yearly',
]

function isRecurrenceFreq(value: string): value is RecurrenceFreq {
  return RECURRENCE_FREQUENCIES.some((freq) => freq === value)
}

/**
 * 把 jsonb 轉成 Recurrence。
 *
 * 資料庫只保證「是合法 jsonb」，不保證形狀；契約（src/data/repos/types.ts）
 * 是唯一的形狀來源，所以在邊界檢查一次，壞資料就拋錯而不是送到 UI。
 */
function toRecurrence(value: unknown): Recurrence | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('calendar_events.recurrence 格式錯誤：應為物件或 null')
  }

  const record = value as Record<string, unknown>

  const freq = record.freq
  if (typeof freq !== 'string' || !isRecurrenceFreq(freq)) {
    throw new Error('calendar_events.recurrence.freq 格式錯誤')
  }

  const interval = record.interval
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1) {
    throw new Error('calendar_events.recurrence.interval 必須是 >= 1 的整數')
  }

  const until = record.until
  if (until !== undefined && until !== null && typeof until !== 'string') {
    throw new Error('calendar_events.recurrence.until 必須是 YYYY-MM-DD 字串或 null')
  }

  const count = record.count
  if (
    count !== undefined &&
    count !== null &&
    (typeof count !== 'number' || !Number.isInteger(count) || count < 1)
  ) {
    throw new Error('calendar_events.recurrence.count 必須是 >= 1 的整數或 null')
  }

  const rawWeekdays = record.byWeekday
  let byWeekday: readonly number[] | undefined
  if (rawWeekdays !== undefined && rawWeekdays !== null) {
    if (!Array.isArray(rawWeekdays)) {
      throw new Error('calendar_events.recurrence.byWeekday 必須是數字陣列')
    }
    byWeekday = rawWeekdays.map((day: unknown) => {
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) {
        throw new Error('calendar_events.recurrence.byWeekday 只能是 0..6 的整數')
      }
      return day
    })
  }

  return {
    freq,
    interval,
    until: until ?? null,
    count: count ?? null,
    ...(byWeekday === undefined ? {} : { byWeekday }),
  }
}

// ---------------------------------------------------------------------------
// 列 → 領域型別
// ---------------------------------------------------------------------------

function toCalendarEvent(row: CalendarEventRow): CalendarEvent {
  return {
    id: row.id,
    coupleId: row.couple_id,
    ownerId: row.owner_id,
    title: row.title,
    notes: row.notes,
    startsOn: row.starts_on,
    startsAt: toHhMm(row.starts_at),
    endsOn: row.ends_on,
    endsAt: toHhMm(row.ends_at),
    allDay: row.all_day,
    recurrence: toRecurrence(row.recurrence),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }
}

function toEventException(row: EventExceptionRow): EventException {
  if (row.kind !== 'cancelled') {
    // 資料庫的 check 已限制 kind = 'cancelled'；走到這裡代表契約被破壞。
    throw new Error(`event_exceptions.kind 格式錯誤：${row.kind}`)
  }
  return {
    id: row.id,
    eventId: row.event_id,
    occurrenceDate: row.occurrence_date,
    kind: 'cancelled',
  }
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function assertDateKey(name: string, value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} 必須是 YYYY-MM-DD，收到「${value}」`)
  }
}

/**
 * 目前登入者的 couple（§4.2.8）。
 * couples 的 RLS 只回傳自己的那一列，所以這裡不需要帶任何條件。
 * 日曆是共享資料，建立事件時一定要有 couple 邊界。
 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase
    .from('couples')
    .select('id')
    .maybeSingle<CoupleIdRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('尚未配對：找不到 couple，無法存取共享日曆（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法建立日曆事件')
  return data.user.id
}

/** 讀回目前版本，用於把「0 列」轉成可診斷的 ConflictError（§6.2）。 */
async function readVersion(id: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('calendar_events')
    .select('version')
    .eq('id', id)
    .maybeSingle<VersionRow>()

  if (error) rethrow(error)
  return data ? data.version : null
}

async function throwVersionConflict(id: string, expectedVersion: number): Promise<never> {
  const actual = await readVersion(id)
  // 事件不存在（或已被刪到看不到）時 actual 為 null；仍依契約拋 ConflictError。
  throw new ConflictError(id, expectedVersion, actual ?? expectedVersion)
}

/** 新事件的欄位（不含 id / version / 時間戳，這些由資料庫產生）。 */
function toInsertRow(
  input: NewCalendarEvent,
  coupleId: string,
  ownerId: string,
): Record<string, unknown> {
  return {
    couple_id: coupleId,
    owner_id: ownerId,
    title: input.title,
    notes: input.notes,
    starts_on: input.startsOn,
    starts_at: input.startsAt,
    ends_on: input.endsOn,
    ends_at: input.endsAt,
    all_day: input.allDay,
    recurrence: input.recurrence,
  }
}

/** 更新時可改的欄位（owner_id / couple_id 刻意不開放修改）。 */
function toUpdateRow(input: NewCalendarEvent): Record<string, unknown> {
  return {
    title: input.title,
    notes: input.notes,
    starts_on: input.startsOn,
    starts_at: input.startsAt,
    ends_on: input.endsOn,
    ends_at: input.endsAt,
    all_day: input.allDay,
    recurrence: input.recurrence,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const calendarEventRepo: CalendarEventRepo = {
  /**
   * 取回與 [rangeStart, rangeEnd] 可能重疊的事件（§4.1；展開由
   * src/lib/recurrence.ts 的 expandOccurrences 負責）。
   *
   * 條件（契約指定）：
   *   deleted_at is null
   *   and starts_on <= rangeEnd
   *   and (recurrence is not null or ends_on is null or ends_on >= rangeStart)
   */
  async listBetween(rangeStart: string, rangeEnd: string): Promise<readonly CalendarEvent[]> {
    assertDateKey('rangeStart', rangeStart)
    assertDateKey('rangeEnd', rangeEnd)

    const overlapFilter = [
      'recurrence.not.is.null',
      'ends_on.is.null',
      `ends_on.gte.${rangeStart}`,
    ].join(',')

    const { data, error } = await supabase
      .from('calendar_events')
      .select('*')
      .is('deleted_at', null)
      .lte('starts_on', rangeEnd)
      .or(overlapFilter)
      .order('starts_on', { ascending: true })
      .returns<CalendarEventRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toCalendarEvent)
  },

  /** 取回範圍內被取消的單次發生日期（§4.1「只刪這一次」）。 */
  async listCancelledOccurrences(
    rangeStart: string,
    rangeEnd: string,
  ): Promise<readonly EventException[]> {
    assertDateKey('rangeStart', rangeStart)
    assertDateKey('rangeEnd', rangeEnd)

    const { data, error } = await supabase
      .from('event_exceptions')
      .select('id, event_id, occurrence_date, kind')
      .gte('occurrence_date', rangeStart)
      .lte('occurrence_date', rangeEnd)
      .returns<EventExceptionRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toEventException)
  },

  /**
   * 建立事件（§4.1 建立事件）。
   * 日曆共享：couple_id 由資料庫端的 RLS 身分決定，這裡先查自己的 couple；
   * owner_id 必須是本人，否則 insert 政策會拒絕（§6.10）。
   */
  async create(input: NewCalendarEvent): Promise<CalendarEvent> {
    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('calendar_events')
      .insert(toInsertRow(input, coupleId, ownerId))
      .select('*')
      .single<CalendarEventRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('建立日曆事件失敗：資料庫未回傳資料')
    return toCalendarEvent(data)
  },

  /**
   * 更新事件（共享編輯，§4.2.8、Q26）。
   * 樂觀鎖（§6.2）：version 不符合時 update 影響 0 列 → ConflictError。
   */
  async update(
    id: string,
    patch: NewCalendarEvent,
    expectedVersion: number,
  ): Promise<CalendarEvent> {
    const { data, error } = await supabase
      .from('calendar_events')
      .update(toUpdateRow(patch))
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('*')
      .returns<CalendarEventRow[]>()

    if (error) rethrow(error)

    const row = data?.[0]
    if (!row) return throwVersionConflict(id, expectedVersion)
    return toCalendarEvent(row)
  },

  /**
   * 軟刪除整個系列（§4.1「刪除全部」、§7.1 deleted_at）。
   * 與 update 一樣帶 version 檢查（§6.2）。
   */
  async remove(id: string, expectedVersion: number): Promise<void> {
    const { data, error } = await supabase
      .from('calendar_events')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('version', expectedVersion)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)

    if (!data || data.length === 0) {
      // 0 列＝版本衝突（或事件已不可見），一律依契約拋 ConflictError。
      await throwVersionConflict(id, expectedVersion)
    }
  },

  /**
   * 只取消某一天的發生（§4.1「只刪這一次」）。
   * 以 upsert + unique (event_id, occurrence_date) 保證冪等（§6.2）。
   * couple_id 從事件列取得：事件看不到（不同 couple）就不會取消成功。
   */
  async cancelOccurrence(eventId: string, occurrenceDate: string): Promise<void> {
    assertDateKey('occurrenceDate', occurrenceDate)

    const { data, error } = await supabase
      .from('calendar_events')
      .select('couple_id')
      .eq('id', eventId)
      .maybeSingle<EventCoupleRow>()

    if (error) rethrow(error)
    if (!data) throw new Error(`找不到事件或無權限：${eventId}`)

    const { error: upsertError } = await supabase.from('event_exceptions').upsert(
      {
        couple_id: data.couple_id,
        event_id: eventId,
        occurrence_date: occurrenceDate,
        kind: 'cancelled',
      },
      { onConflict: 'event_id,occurrence_date' },
    )

    if (upsertError) rethrow(upsertError)
  },
}
