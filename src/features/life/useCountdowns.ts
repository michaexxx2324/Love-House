import { useCallback, useEffect, useRef, useState } from 'react'

import { countdownRepo } from '../../data/repos/countdowns'
import type { Countdown, NewCountdown } from '../../data/repos/types'
import { mutationErrorMessage } from './errors'

/**
 * 倒數／紀念日的資料載入與寫入（PROJECT.md §4.3 M4.2、§6.2 同步策略）。
 *
 * 與 useTodos 同一套做法：
 * - 進畫面載入一次、回分頁或下拉重新整理；不常駐連線（§6.12）。
 * - 寫入採樂觀鎖，衝突時顯示「這筆已被改過」並重新載入，不自動覆蓋。
 * - 成功後用 repository 回傳的那一列更新本機清單，不必再拉一次網路。
 *
 * 「下一次是哪一天、還有幾天」不在這裡算：交給 countdownMath.ts 的純函式，
 * 這層只負責資料。
 */

export type CountdownsStatus = 'loading' | 'ready' | 'error'

export interface UseCountdownsResult {
  readonly status: CountdownsStatus
  readonly countdowns: readonly Countdown[]
  /** 首次載入或重新整理失敗的訊息（已有資料時只當橫幅）。 */
  readonly error: string | null
  /** 寫入失敗的訊息（例如版本衝突）。 */
  readonly actionError: string | null
  readonly refreshing: boolean
  readonly reload: (mode?: 'initial' | 'refresh') => void
  readonly dismissActionError: () => void
  /** 成功回傳 true；失敗已寫入 actionError。 */
  readonly createCountdown: (input: NewCountdown) => Promise<boolean>
  readonly updateCountdown: (
    id: string,
    input: NewCountdown,
    expectedVersion: number,
  ) => Promise<boolean>
  readonly removeCountdown: (id: string, expectedVersion: number) => Promise<boolean>
}

interface LoadState {
  readonly status: CountdownsStatus
  readonly countdowns: readonly Countdown[]
  readonly error: string | null
}

const INITIAL_STATE: LoadState = { status: 'loading', countdowns: [], error: null }

export function useCountdowns(): UseCountdownsResult {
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
      const countdowns = await countdownRepo.list()

      // 重新整理時舊回應不可覆蓋新狀態。
      if (requestId.current !== currentRequest) return
      setState({ status: 'ready', countdowns, error: null })
    } catch (caught) {
      if (requestId.current !== currentRequest) return

      setState((previous) => ({
        // 已有資料時保留清單，只顯示錯誤橫幅。
        status: previous.status === 'ready' ? 'ready' : 'error',
        countdowns: previous.status === 'ready' ? previous.countdowns : [],
        error: mutationErrorMessage('讀取倒數', caught),
      }))
    } finally {
      if (requestId.current === currentRequest) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load('initial')

    return () => {
      // 讓進行中的請求作廢，避免舊資料覆蓋新狀態。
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

  /** 寫入包裝：統一錯誤訊息；版本衝突時順手重新載入，讓畫面回到最新版本。 */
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

  /** 寫入成功後的本機更新：一律回到 ready，讓「先寫入、後載入失敗」也能看到結果。 */
  const replaceCountdowns = useCallback(
    (update: (list: readonly Countdown[]) => readonly Countdown[]) => {
      setState((previous) => ({
        status: 'ready',
        countdowns: update(previous.countdowns),
        error: null,
      }))
    },
    [],
  )

  const createCountdown = useCallback(
    (input: NewCountdown) =>
      runWrite('新增倒數', async () => {
        const created = await countdownRepo.create(input)
        replaceCountdowns((list) => [...list, created])
      }),
    [replaceCountdowns, runWrite],
  )

  const updateCountdown = useCallback(
    (id: string, input: NewCountdown, expectedVersion: number) =>
      runWrite('修改倒數', async () => {
        const updated = await countdownRepo.update(id, input, expectedVersion)
        replaceCountdowns((list) =>
          list.map((countdown) => (countdown.id === id ? updated : countdown)),
        )
      }),
    [replaceCountdowns, runWrite],
  )

  const removeCountdown = useCallback(
    (id: string, expectedVersion: number) =>
      runWrite('刪除倒數', async () => {
        await countdownRepo.remove(id, expectedVersion)
        replaceCountdowns((list) => list.filter((countdown) => countdown.id !== id))
      }),
    [replaceCountdowns, runWrite],
  )

  return {
    status: state.status,
    countdowns: state.countdowns,
    error: state.error,
    actionError,
    refreshing,
    reload,
    dismissActionError,
    createCountdown,
    updateCountdown,
    removeCountdown,
  }
}
