import { useCallback, useEffect, useRef, useState } from 'react'

import type { Wallet } from '../../../data/repos/types'
import { walletRepo } from '../../../data/repos/wallets'
import { errorMessage } from './errors'

/**
 * 存錢目標區塊要用的錢包清單。
 *
 * 為什麼要自己載入：local.tsx 目前只把 `goals` 傳進 GoalList，沒有傳 wallets；
 * 「存入／提出」需要知道有沒有未歸檔錢包、以及每筆存款的錢包名稱，所以這裡
 * 用 `walletRepo.listByLedger(ledgerId)` 補齊（只讀，不寫入任何資料）。
 *
 * 若之後畫面直接把 wallets 傳進來（GoalList 的 `wallets` prop），就不會再查一次，
 * 也避免「畫面剛歸檔錢包、下拉還是舊資料」的不一致。
 */

const EMPTY_WALLETS: readonly Wallet[] = []

export interface GoalWalletsResult {
  /** 該帳本的全部錢包（含已歸檔，歷史紀錄需要名稱） */
  readonly wallets: readonly Wallet[]
  readonly loading: boolean
  readonly error: string | null
  /** 重新讀取（開啟存入表單時呼叫，讓歸檔狀態是最新的） */
  readonly reload: () => void
}

export function useGoalWallets(
  ledgerId: string,
  provided: readonly Wallet[] | undefined,
): GoalWalletsResult {
  const [wallets, setWallets] = useState<readonly Wallet[]>(provided ?? EMPTY_WALLETS)
  const [loading, setLoading] = useState(provided === undefined)
  const [error, setError] = useState<string | null>(null)
  /** 只採信最後一次請求的回應，避免舊資料覆蓋新資料。 */
  const requestId = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    // 由呼叫方提供時，不再自行查詢（單一資料來源）。
    if (provided !== undefined) return

    requestId.current += 1
    const currentRequest = requestId.current
    setLoading(true)

    try {
      const list = await walletRepo.listByLedger(ledgerId)
      if (requestId.current !== currentRequest) return
      setWallets(list)
      setError(null)
    } catch (caught) {
      if (requestId.current !== currentRequest) return
      setError(`讀取錢包失敗：${errorMessage(caught)}`)
    } finally {
      if (requestId.current === currentRequest) setLoading(false)
    }
  }, [ledgerId, provided])

  useEffect(() => {
    if (provided !== undefined) {
      setWallets(provided)
      setLoading(false)
      setError(null)
      return
    }

    void load()

    return () => {
      // 離開或換帳本時讓進行中的請求作廢。
      requestId.current += 1
    }
  }, [load, provided])

  const reload = useCallback((): void => {
    void load()
  }, [load])

  return { wallets, loading, error, reload }
}
