import { useCallback, useEffect, useRef, useState } from 'react'

import { categoryRepo } from '../../data/repos/categories'
import { ledgerRepo } from '../../data/repos/ledger'
import { transactionRepo } from '../../data/repos/transactions'
import type { Category, Wallet } from '../../data/repos/types'
import { walletRepo } from '../../data/repos/wallets'
import { errorMessage } from './errors'
import { buildLedgerByDate, monthDateRange } from './ledgerAggregate'
import type { DayLedgerSummary } from './ledgerAggregate'

/**
 * 日曆頁的「當月帳目」資料（M3.1、PROJECT.md §4.2.1、§4.2.5、§4.2.6）。
 *
 * 一次載入這個月要用的東西：
 *   我的個人帳本 → 錢包、分類、旅行帳本 id、本月交易 → 彙總成 byDate
 *
 * 兩個容易踩到的點（見 ledgerAggregate.ts 與 data/repos/transactions.ts）：
 * 1. `transactionRepo.listByRange` 回傳「我的帳本 ∪ 我可見的 shared」，
 *    旅行帳本也是 couple 可見，所以必定混進來；這裡先用 listTripLedgers 的 id 集合濾掉。
 * 2. 分攤金額只能在 UI 外面算好：`byDate` 內的 expenseMinor / incomeMinor
 *    已經是 `viewerShareMinor`（我的份額），畫面不得再加總或自行除比例。
 *
 * viewerUserId 的來源：個人帳本的 `ownerUserId` 一定是目前登入者
 * （ledgerRepo.ensurePersonal 以 owner_user_id = auth.uid() 查找／建立），
 * 所以不必額外呼叫 auth（features 不得 import features/auth，見 §8）。
 *
 * 同步策略同 M1（§6.2）：不做常駐連線，換月或下拉重新整理時重新查詢。
 */

export type MonthLedgerStatus = 'loading' | 'ready' | 'error'

export interface CreateExpenseInput {
  /** YYYY-MM-DD；由日曆選取日固定帶入 */
  readonly occurredOn: string
  /** 最小單位整數，必 > 0 */
  readonly amountMinor: number
  readonly walletId: string
  readonly categoryId: string | null
  readonly note: string | null
}

export interface MonthLedgerResult {
  readonly status: MonthLedgerStatus
  /** 載入／重新整理失敗的中文訊息；已有資料時只當區塊內提示，不清空 */
  readonly error: string | null
  /** 日期（YYYY-MM-DD）→ 當日帳目（旅行帳本已排除、金額已按我的份額） */
  readonly byDate: Map<string, DayLedgerSummary>
  /** 我的個人帳本、未歸檔的錢包（快速記帳的選項） */
  readonly wallets: readonly Wallet[]
  /** 我的個人帳本的分類（快速記帳的選項；已軟刪除的不會出現） */
  readonly categories: readonly Category[]
  readonly reload: () => void
  readonly createExpense: (input: CreateExpenseInput) => Promise<void>
}

interface LoadState {
  readonly status: MonthLedgerStatus
  readonly byDate: Map<string, DayLedgerSummary>
  readonly wallets: readonly Wallet[]
  readonly categories: readonly Category[]
  readonly error: string | null
}

const EMPTY_BY_DATE = new Map<string, DayLedgerSummary>()
const EMPTY_WALLETS: readonly Wallet[] = []
const EMPTY_CATEGORIES: readonly Category[] = []

const INITIAL_STATE: LoadState = {
  status: 'loading',
  byDate: EMPTY_BY_DATE,
  wallets: EMPTY_WALLETS,
  categories: EMPTY_CATEGORIES,
  error: null,
}

/** 本地帳本不做換算（M2 的既成事實；匯率屬旅行記帳）。 */
const LOCAL_FX_RATE = 1

/** 個人帳本的預設分攤比例：private 交易用不到，但 draft 契約要求填。 */
const DEFAULT_SPLIT_RATIO = 0.5

export function useMonthLedger(year: number, monthIndex: number): MonthLedgerResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
  const requestId = useRef(0)

  /**
   * 寫入時要用的帳本 id 與錢包。
   *
   * 放 ref 而不是 state：createExpense 只在使用者按「儲存」時呼叫，
   * 不需要因為載入新資料而讓整個畫面重新建立函式；
   * 也保證 createExpense 拿到的是「最近一次成功載入」的錢包幣別。
   */
  const ledgerIdRef = useRef<string | null>(null)
  const walletsRef = useRef<readonly Wallet[]>([])

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      requestId.current += 1
      const currentRequest = requestId.current

      if (mode === 'initial') setState(INITIAL_STATE)

      try {
        const ledger = await ledgerRepo.ensurePersonal()
        const range = monthDateRange(year, monthIndex)
        const [wallets, categories, tripLedgers, transactions] = await Promise.all([
          walletRepo.listByLedger(ledger.id),
          categoryRepo.listByLedger(ledger.id),
          ledgerRepo.listTripLedgers(),
          transactionRepo.listByRange(ledger.id, range.start, range.end),
        ])

        // 換月或重複重整時，舊回應不可覆蓋新狀態。
        if (requestId.current !== currentRequest) return

        const viewerUserId = ledger.ownerUserId
        if (viewerUserId === null) {
          throw new Error('個人帳本缺少擁有人，無法計算我的份額')
        }

        ledgerIdRef.current = ledger.id
        walletsRef.current = wallets

        setState({
          status: 'ready',
          byDate: buildLedgerByDate({
            transactions,
            tripLedgerIds: new Set(tripLedgers.map((tripLedger) => tripLedger.id)),
            viewerUserId,
          }),
          wallets: wallets.filter((wallet) => !wallet.archived),
          categories,
          error: null,
        })
      } catch (caught) {
        if (requestId.current !== currentRequest) return

        setState((previous) => ({
          // 已有資料時保留畫面，只顯示錯誤提示，不清空使用者正在看的帳目。
          status: previous.status === 'ready' ? 'ready' : 'error',
          byDate: previous.status === 'ready' ? previous.byDate : EMPTY_BY_DATE,
          wallets: previous.status === 'ready' ? previous.wallets : EMPTY_WALLETS,
          categories: previous.status === 'ready' ? previous.categories : EMPTY_CATEGORIES,
          error: `讀取帳目失敗：${errorMessage(caught)}`,
        }))
      }
    },
    [year, monthIndex],
  )

  useEffect(() => {
    void load('initial')

    return () => {
      // 讓進行中的請求作廢，避免換月後舊資料覆蓋新資料。
      requestId.current += 1
    }
  }, [load])

  const reload = useCallback(() => {
    void load('refresh')
  }, [load])

  /**
   * 新增一筆支出（只記進我的個人帳本、私人）。
   *
   * 金額幣別跟著錢包走（不換算），成功後重新載入，讓 byDate 與日曆格子立即更新。
   * 失敗一律往上拋，由表單顯示中文錯誤（不吞錯）。
   */
  const createExpense = useCallback(
    async (input: CreateExpenseInput): Promise<void> => {
      if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
        throw new Error('金額必須是大於 0 的金額')
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.occurredOn)) {
        throw new Error(`日期格式不正確：${input.occurredOn}`)
      }

      const wallet = walletsRef.current.find((item) => item.id === input.walletId)
      if (wallet === undefined) {
        throw new Error('找不到錢包，請重新整理後再試')
      }

      const ledgerId = ledgerIdRef.current ?? (await ledgerRepo.ensurePersonal()).id

      await transactionRepo.create(ledgerId, {
        walletId: input.walletId,
        categoryId: input.categoryId,
        kind: 'expense',
        amountMinor: input.amountMinor,
        baseAmountMinor: input.amountMinor,
        currency: wallet.currency,
        fxRate: LOCAL_FX_RATE,
        occurredOn: input.occurredOn,
        note: input.note,
        attribution: 'self',
        splitRatio: DEFAULT_SPLIT_RATIO,
      })

      // 讓當日帳目與格子淨額立即反映新交易；等重新載入完才讓表單關閉。
      await load('refresh')
    },
    [load],
  )

  return {
    status: state.status,
    error: state.error,
    byDate: state.byDate,
    wallets: state.wallets,
    categories: state.categories,
    reload,
    createExpense,
  }
}
