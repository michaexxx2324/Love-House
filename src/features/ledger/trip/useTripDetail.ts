import { useCallback, useEffect, useRef, useState } from 'react'

import type { Category, Transaction, Trip, Wallet } from '../../../data/repos/types'
import { categoryRepo } from '../../../data/repos/categories'
import { transactionRepo } from '../../../data/repos/transactions'
import { tripRepo } from '../../../data/repos/trips'
import { walletRepo } from '../../../data/repos/wallets'
import { errorMessage } from './errors'
import { tripLedgerTransactions } from './math'
import { TRIP_LEDGER_RANGE_END, TRIP_LEDGER_RANGE_START } from './range'

/**
 * 單一旅行的資料載入（PROJECT.md §4.2.3、§4.2.4、§6.2）。
 *
 * 一次取回：旅行、該旅行帳本的全部交易、錢包、分類。
 * 全部資料都是「這本旅行帳本」的；可見性交給 RLS（§4.2.8），這裡不過濾。
 */

export type TripDetailStatus = 'loading' | 'ready' | 'error' | 'notFound'

export interface TripDetailResult {
  readonly status: TripDetailStatus
  readonly trip: Trip | null
  readonly transactions: readonly Transaction[]
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
  readonly error: string | null
  readonly refreshing: boolean
  readonly reload: (mode?: 'initial' | 'refresh') => void
}

interface LoadState {
  readonly status: TripDetailStatus
  readonly trip: Trip | null
  readonly transactions: readonly Transaction[]
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
  readonly error: string | null
}

const INITIAL_STATE: LoadState = {
  status: 'loading',
  trip: null,
  transactions: [],
  wallets: [],
  categories: [],
  error: null,
}

const NOT_FOUND_STATE: LoadState = {
  ...INITIAL_STATE,
  status: 'notFound',
  error: '找不到這趟旅行，可能已被刪除。',
}

export function useTripDetail(tripId: string | undefined): TripDetailResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
  const [refreshing, setRefreshing] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      requestId.current += 1
      const currentRequest = requestId.current

      if (tripId === undefined || tripId.length === 0) {
        setState(NOT_FOUND_STATE)
        return
      }

      if (mode === 'initial') {
        setState(INITIAL_STATE)
      } else {
        setRefreshing(true)
      }

      try {
        const trip = await tripRepo.get(tripId)
        if (requestId.current !== currentRequest) return

        if (trip === null) {
          setState(NOT_FOUND_STATE)
          return
        }

        const [returnedTransactions, wallets, categories] = await Promise.all([
          transactionRepo.listByRange(
            trip.ledgerId,
            TRIP_LEDGER_RANGE_START,
            TRIP_LEDGER_RANGE_END,
          ),
          walletRepo.listByLedger(trip.ledgerId),
          categoryRepo.listByLedger(trip.ledgerId),
        ])

        if (requestId.current !== currentRequest) return

        setState({
          status: 'ready',
          trip,
          // listByRange 會一併回傳其他帳本的可見 shared 交易；旅行頁只要旅行帳本。
          transactions: tripLedgerTransactions(returnedTransactions, trip.ledgerId),
          wallets,
          categories,
          error: null,
        })
      } catch (caught) {
        if (requestId.current !== currentRequest) return

        setState((previous) => ({
          // 已有資料時保留畫面，只顯示錯誤橫幅。
          status: previous.status === 'ready' ? 'ready' : 'error',
          trip: previous.status === 'ready' ? previous.trip : null,
          transactions: previous.status === 'ready' ? previous.transactions : [],
          wallets: previous.status === 'ready' ? previous.wallets : [],
          categories: previous.status === 'ready' ? previous.categories : [],
          error: `讀取旅行失敗：${errorMessage(caught)}`,
        }))
      } finally {
        if (requestId.current === currentRequest) setRefreshing(false)
      }
    },
    [tripId],
  )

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

  return {
    status: state.status,
    trip: state.trip,
    transactions: state.transactions,
    wallets: state.wallets,
    categories: state.categories,
    error: state.error,
    refreshing,
    reload,
  }
}
