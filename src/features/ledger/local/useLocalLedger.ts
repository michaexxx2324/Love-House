import { useCallback, useEffect, useRef, useState } from 'react'

import { categoryRepo } from '../../../data/repos/categories'
import { goalRepo } from '../../../data/repos/goals'
import { ledgerRepo } from '../../../data/repos/ledger'
import type { Category, Goal, Ledger, Transaction, Wallet } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import { walletRepo } from '../../../data/repos/wallets'
import { errorMessage } from './errors'

/**
 * 個人帳本的資料載入（PROJECT.md §4.2.1、§4.2.2、§6.2）。
 *
 * 一次載入「我的帳本」需要的全部資料：
 *   帳本 → 錢包、分類、交易、存錢目標；外加旅行帳本 id（用來排除旅行支出）
 *
 * 注意 `transactionRepo.listByRange` 的語意是「我的帳本 ∪ 我可見的 couple 交易」
 * （契約在此放寬成這樣），所以回傳清單會包含：
 *   - 對方付的「算兩人」交易（正確，分攤交給 summariseMonth 算）
 *   - **旅行帳本的交易**（visibilityScope = couple）
 * 後者要依 §4.2.6 的「旅行是否計入」開關決定，因此這裡一併取出旅行帳本 id，
 * 讓畫面能排除旅行帳本；不能直接假設回傳的只有我的個人帳本。
 *
 * 為什麼一次把交易全部載入，而不是只載本月：
 * - 錢包餘額的定義是「期初 + **所有**交易」（§7.3-2），只載本月會把餘額算錯。
 * - 契約只提供 `listByRange(ledgerId, startDate, endDate)`，沒有 listAll，
 *   所以用最寬的日期區間取全部；換月時不必重新查詢，直接在本機挑出該月。
 * - 代價：資料量大時這條查詢會很重（Supabase 預設單次上限 1000 列）。
 *   M2 只有兩人、單一帳本，先接受；日後要改由 repo 提供分頁或 SQL 聚合。
 *
 * 錯誤不吞：載入失敗時保留已顯示的資料，只把錯誤交給畫面當橫幅顯示；
 * 第一次就失敗才進 error 狀態（顯示整頁錯誤與「重新載入」）。
 */

/** 取「全部」用的日期區間；語意上等於不設限（契約沒有 listAll）。 */
const ALL_TIME_START = '1970-01-01'
const ALL_TIME_END = '2999-12-31'

export type LocalLedgerStatus = 'loading' | 'ready' | 'error'

export interface LocalLedgerData {
  readonly ledger: Ledger
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
  readonly goals: readonly Goal[]
  /**
   * 我可見的全部交易：我的帳本 ∪ 對方標成「算兩人」的 ∪ 旅行帳本。
   * 月結、列表與餘額各自挑需要的子集（見 local.tsx）。
   */
  readonly transactions: readonly Transaction[]
  /** 旅行帳本 id：用來把旅行支出排除在月度總額之外（§4.2.6 預設關）。 */
  readonly tripLedgerIds: ReadonlySet<string>
}

export interface LocalLedgerResult {
  readonly status: LocalLedgerStatus
  readonly data: LocalLedgerData | null
  /** 載入／重新整理失敗的訊息；已有資料時只當橫幅顯示。 */
  readonly error: string | null
  readonly refreshing: boolean
  readonly reload: (mode?: 'initial' | 'refresh') => void
}

interface LoadState {
  readonly status: LocalLedgerStatus
  readonly data: LocalLedgerData | null
  readonly error: string | null
}

const INITIAL_STATE: LoadState = { status: 'loading', data: null, error: null }

export function useLocalLedger(): LocalLedgerResult {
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
      const ledger = await ledgerRepo.ensurePersonal()
      const [wallets, categories, transactions, goals, tripLedgers] = await Promise.all([
        walletRepo.listByLedger(ledger.id),
        categoryRepo.listByLedger(ledger.id),
        transactionRepo.listByRange(ledger.id, ALL_TIME_START, ALL_TIME_END),
        goalRepo.listByLedger(ledger.id),
        ledgerRepo.listTripLedgers(),
      ])

      // 重複重整時，舊回應不可覆蓋新狀態。
      if (requestId.current !== currentRequest) return

      setState({
        status: 'ready',
        data: {
          ledger,
          wallets,
          categories,
          goals,
          transactions,
          tripLedgerIds: new Set(tripLedgers.map((tripLedger) => tripLedger.id)),
        },
        error: null,
      })
    } catch (error) {
      if (requestId.current !== currentRequest) return

      setState((previous) => ({
        // 已有資料時保留畫面，只顯示錯誤橫幅，不清空使用者正在看的帳。
        status: previous.status === 'ready' ? 'ready' : 'error',
        data: previous.status === 'ready' ? previous.data : null,
        error: `讀取帳本失敗：${errorMessage(error)}`,
      }))
    } finally {
      if (requestId.current === currentRequest) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load('initial')

    return () => {
      // 讓進行中的請求作廢，避免離開畫面後舊資料覆蓋新資料。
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
    data: state.data,
    error: state.error,
    refreshing,
    reload,
  }
}
