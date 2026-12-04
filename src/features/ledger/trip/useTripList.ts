import { useCallback, useEffect, useRef, useState } from 'react'

import type { Trip } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import { tripRepo } from '../../../data/repos/trips'
import type { Minor } from '../../../lib/money'
import { errorMessage } from './errors'
import { reportableExpenses, totalExpenseMinor, tripLedgerTransactions } from './math'
import { TRIP_LEDGER_RANGE_END, TRIP_LEDGER_RANGE_START } from './range'

/**
 * 旅行總覽的資料載入（PROJECT.md §4.2.3、§6.2 同步策略）。
 *
 * tripRepo.list() 拿所有旅行（可見性由 RLS 決定，旅行帳本兩人共用、不做前端過濾）。
 * 每趟旅行再用 transactionRepo.listByRange 拿該帳本全部交易，算總支出。
 * 總支出只算「計入報表」的支出：排除轉帳與未確認 OCR（§7.3-1、§7.3-11）。
 *
 * 兩機同步沿用 M1 的做法：下拉重新整理，不常駐連線。
 */

export type TripListStatus = 'loading' | 'ready' | 'error'

export interface TripListRow {
  readonly trip: Trip
  /** 兩人合計的旅行支出（結算幣別） */
  readonly totalMinor: Minor
  readonly expenseCount: number
}

export interface TripListResult {
  readonly status: TripListStatus
  readonly rows: readonly TripListRow[]
  /** 載入或重新整理失敗的訊息；已有資料時只顯示橫幅，不清空列表 */
  readonly error: string | null
  readonly refreshing: boolean
  readonly reload: (mode?: 'initial' | 'refresh') => void
}

interface LoadState {
  readonly status: TripListStatus
  readonly rows: readonly TripListRow[]
  readonly error: string | null
}

const INITIAL_STATE: LoadState = { status: 'loading', rows: [], error: null }

export function useTripList(): TripListResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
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
      const trips = await tripRepo.list()

      const rows = await Promise.all(
        trips.map(async (trip): Promise<TripListRow> => {
          const returned = await transactionRepo.listByRange(
            trip.ledgerId,
            TRIP_LEDGER_RANGE_START,
            TRIP_LEDGER_RANGE_END,
          )
          // listByRange 會一併回傳其他帳本的可見 shared 交易，旅行統計只要旅行帳本。
          const transactions = tripLedgerTransactions(returned, trip.ledgerId)
          return {
            trip,
            totalMinor: totalExpenseMinor(transactions),
            expenseCount: reportableExpenses(transactions).length,
          }
        }),
      )

      // 重新整理時舊回應不可覆蓋新狀態。
      if (requestId.current !== currentRequest) return
      setState({ status: 'ready', rows, error: null })
    } catch (caught) {
      if (requestId.current !== currentRequest) return

      setState((previous) => ({
        // 已有資料時保留列表，只顯示錯誤橫幅。
        status: previous.status === 'ready' ? 'ready' : 'error',
        rows: previous.status === 'ready' ? previous.rows : [],
        error: `讀取旅行失敗：${errorMessage(caught)}`,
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

  return {
    status: state.status,
    rows: state.rows,
    error: state.error,
    refreshing,
    reload,
  }
}
