import { useCallback, useEffect, useRef, useState } from 'react'

import { calendarEventRepo } from '../../data/repos/events'
import { errorMessage } from './errors'
import { monthGridRange } from './monthGrid'
import { buildOccurrencesByDate } from './occurrences'
import type { CalendarOccurrence } from './types'

/**
 * 月視圖的資料載入（PROJECT.md §4.1「共用日曆」、§6.2 同步策略）。
 *
 * 流程：calendarEventRepo.listBetween + listCancelledOccurrences
 *       → expandOccurrences 展開重複系列 → 排除被取消的單次發生
 *       → 「日期 → 當天事件陣列」。
 *
 * 兩機同步在 M1 是「下拉重新整理」：畫面不自行輪詢、不常駐連線
 * （PROJECT.md §6.2 明訂不做常駐長連線）。所有寫入後也呼叫 reload。
 */

export type MonthEventsStatus = 'loading' | 'ready' | 'error'

export interface MonthEventsResult {
  readonly status: MonthEventsStatus
  /** 日期（YYYY-MM-DD）→ 當天已排序的事件發生列表 */
  readonly occurrencesByDate: ReadonlyMap<string, readonly CalendarOccurrence[]>
  /** 載入／重新整理失敗的訊息；已有資料時只當橫幅顯示，不清空月曆 */
  readonly error: string | null
  readonly refreshing: boolean
  /** 下拉重新整理（預設）或整頁重試（'initial'） */
  readonly reload: (mode?: 'initial' | 'refresh') => void
}

const EMPTY_OCCURRENCES: ReadonlyMap<string, readonly CalendarOccurrence[]> = new Map()

interface LoadState {
  readonly status: MonthEventsStatus
  readonly occurrencesByDate: ReadonlyMap<string, readonly CalendarOccurrence[]>
  readonly error: string | null
}

const INITIAL_STATE: LoadState = {
  status: 'loading',
  occurrencesByDate: EMPTY_OCCURRENCES,
  error: null,
}

export function useMonthEvents(
  year: number,
  monthIndex: number,
  weekStartsOn = 1,
): MonthEventsResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
  const [refreshing, setRefreshing] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      requestId.current += 1
      const currentRequest = requestId.current

      if (mode === 'initial') {
        setState(INITIAL_STATE)
      } else {
        setRefreshing(true)
      }

      try {
        const range = monthGridRange(year, monthIndex, weekStartsOn)
        const [events, cancelled] = await Promise.all([
          calendarEventRepo.listBetween(range.start, range.end),
          calendarEventRepo.listCancelledOccurrences(range.start, range.end),
        ])

        // 換月或重複重整時，舊回應不可覆蓋新狀態。
        if (requestId.current !== currentRequest) return

        setState({
          status: 'ready',
          occurrencesByDate: buildOccurrencesByDate(events, cancelled, range),
          error: null,
        })
      } catch (error) {
        if (requestId.current !== currentRequest) return

        setState((previous) => ({
          // 已有資料時保留月曆，只顯示錯誤橫幅。
          status: previous.status === 'ready' ? 'ready' : 'error',
          occurrencesByDate:
            previous.status === 'ready' ? previous.occurrencesByDate : EMPTY_OCCURRENCES,
          error: `讀取日曆失敗：${errorMessage(error)}`,
        }))
      } finally {
        if (requestId.current === currentRequest) setRefreshing(false)
      }
    },
    [year, monthIndex, weekStartsOn],
  )

  useEffect(() => {
    void load('initial')

    return () => {
      // 讓進行中的請求作廢，避免換月後舊資料覆蓋新資料。
      requestId.current += 1
      setRefreshing(false)
    }
  }, [load])

  const reload = useCallback(
    (mode: 'initial' | 'refresh' = 'refresh') => {
      void load(mode)
    },
    [load],
  )

  return {
    status: state.status,
    occurrencesByDate: state.occurrencesByDate,
    error: state.error,
    refreshing,
    reload,
  }
}
