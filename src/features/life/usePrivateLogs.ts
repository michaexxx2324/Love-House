import { useCallback, useEffect, useRef, useState } from 'react'

import { intimacyLogRepo } from '../../data/repos/intimacy'
import { periodLogRepo } from '../../data/repos/periods'
import type {
  IntimacyLog,
  NewIntimacyLog,
  NewPeriodLog,
  PeriodLog,
} from '../../data/repos/types'
import { mutationErrorMessage } from './errors'

/**
 * 經期＋親密記錄的載入與寫入（PROJECT.md §4.3 M4.3、§6.2）。
 *
 * 兩張表一起載入（生活頁同一區塊），但各自保留清單：
 * 經期的週期估算只需要 started_on，親密只是一份記錄。
 *
 * 與其他生活模組同一套做法：進畫面／回到分頁／下拉時重新整理（§6.12），
 * 寫入用樂觀鎖，衝突時顯示訊息並重新載入，不自動覆蓋；成功後直接用
 * repository 回傳的那一列更新本機清單。
 *
 * 隱私：這一層不做任何前端可見性過濾（RLS 決定）；不加第二道 PIN（§6.8、§4.3）。
 */

export type PrivateLogsStatus = 'loading' | 'ready' | 'error'

export interface UsePrivateLogsResult {
  readonly status: PrivateLogsStatus
  readonly periods: readonly PeriodLog[]
  readonly intimacy: readonly IntimacyLog[]
  readonly error: string | null
  readonly actionError: string | null
  readonly refreshing: boolean
  readonly reload: (mode?: 'initial' | 'refresh') => void
  readonly dismissActionError: () => void
  readonly createPeriod: (input: NewPeriodLog) => Promise<boolean>
  readonly updatePeriod: (
    id: string,
    input: NewPeriodLog,
    expectedVersion: number,
  ) => Promise<boolean>
  readonly removePeriod: (id: string, expectedVersion: number) => Promise<boolean>
  readonly createIntimacy: (input: NewIntimacyLog) => Promise<boolean>
  readonly updateIntimacy: (
    id: string,
    input: NewIntimacyLog,
    expectedVersion: number,
  ) => Promise<boolean>
  readonly removeIntimacy: (id: string, expectedVersion: number) => Promise<boolean>
}

interface LoadState {
  readonly status: PrivateLogsStatus
  readonly periods: readonly PeriodLog[]
  readonly intimacy: readonly IntimacyLog[]
  readonly error: string | null
}

const INITIAL_STATE: LoadState = { status: 'loading', periods: [], intimacy: [], error: null }

export function usePrivateLogs(): UsePrivateLogsResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
  const [actionError, setActionError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    requestId.current += 1
    const currentRequest = requestId.current

    if (mode === 'initial') {
      setState(INITIAL_STATE)
    } else {
      setRefreshing(true)
    }

    try {
      const [periods, intimacy] = await Promise.all([
        periodLogRepo.list(),
        intimacyLogRepo.list(),
      ])

      if (requestId.current !== currentRequest) return
      setState({ status: 'ready', periods, intimacy, error: null })
    } catch (caught) {
      if (requestId.current !== currentRequest) return

      setState((previous) => ({
        status: previous.status === 'ready' ? 'ready' : 'error',
        periods: previous.status === 'ready' ? previous.periods : [],
        intimacy: previous.status === 'ready' ? previous.intimacy : [],
        error: mutationErrorMessage('讀取生活記錄', caught),
      }))
    } finally {
      if (requestId.current === currentRequest) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load('initial')

    return () => {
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

  const dismissActionError = useCallback(() => setActionError(null), [])

  const runWrite = useCallback(
    async (action: string, write: () => Promise<void>): Promise<boolean> => {
      setActionError(null)
      try {
        await write()
        return true
      } catch (caught) {
        setActionError(mutationErrorMessage(action, caught))
        void load('refresh')
        return false
      }
    },
    [load],
  )

  const createPeriod = useCallback(
    (input: NewPeriodLog) =>
      runWrite('新增經期記錄', async () => {
        const created = await periodLogRepo.create(input)
        setState((previous) => ({
          status: 'ready',
          periods: [...previous.periods, created].sort((a, b) =>
            a.startedOn === b.startedOn ? 0 : a.startedOn < b.startedOn ? 1 : -1,
          ),
          intimacy: previous.intimacy,
          error: null,
        }))
      }),
    [runWrite],
  )

  const updatePeriod = useCallback(
    (id: string, input: NewPeriodLog, expectedVersion: number) =>
      runWrite('修改經期記錄', async () => {
        const updated = await periodLogRepo.update(id, input, expectedVersion)
        setState((previous) => ({
          status: 'ready',
          periods: previous.periods
            .map((log) => (log.id === id ? updated : log))
            .sort((a, b) =>
              a.startedOn === b.startedOn ? 0 : a.startedOn < b.startedOn ? 1 : -1,
            ),
          intimacy: previous.intimacy,
          error: null,
        }))
      }),
    [runWrite],
  )

  const removePeriod = useCallback(
    (id: string, expectedVersion: number) =>
      runWrite('刪除經期記錄', async () => {
        await periodLogRepo.remove(id, expectedVersion)
        setState((previous) => ({
          status: 'ready',
          periods: previous.periods.filter((log) => log.id !== id),
          intimacy: previous.intimacy,
          error: null,
        }))
      }),
    [runWrite],
  )

  const createIntimacy = useCallback(
    (input: NewIntimacyLog) =>
      runWrite('新增親密記錄', async () => {
        const created = await intimacyLogRepo.create(input)
        setState((previous) => ({
          status: 'ready',
          periods: previous.periods,
          intimacy: [created, ...previous.intimacy],
          error: null,
        }))
      }),
    [runWrite],
  )

  const updateIntimacy = useCallback(
    (id: string, input: NewIntimacyLog, expectedVersion: number) =>
      runWrite('修改親密記錄', async () => {
        const updated = await intimacyLogRepo.update(id, input, expectedVersion)
        setState((previous) => ({
          status: 'ready',
          periods: previous.periods,
          intimacy: previous.intimacy
            .map((log) => (log.id === id ? updated : log))
            .sort((a, b) =>
              a.occurredOn === b.occurredOn ? 0 : a.occurredOn < b.occurredOn ? 1 : -1,
            ),
          error: null,
        }))
      }),
    [runWrite],
  )

  const removeIntimacy = useCallback(
    (id: string, expectedVersion: number) =>
      runWrite('刪除親密記錄', async () => {
        await intimacyLogRepo.remove(id, expectedVersion)
        setState((previous) => ({
          status: 'ready',
          periods: previous.periods,
          intimacy: previous.intimacy.filter((log) => log.id !== id),
          error: null,
        }))
      }),
    [runWrite],
  )

  return {
    status: state.status,
    periods: state.periods,
    intimacy: state.intimacy,
    error: state.error,
    actionError,
    refreshing,
    reload,
    dismissActionError,
    createPeriod,
    updatePeriod,
    removePeriod,
    createIntimacy,
    updateIntimacy,
    removeIntimacy,
  }
}
