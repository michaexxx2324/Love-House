import { useCallback, useEffect, useRef, useState } from 'react'

import { categoryRepo } from '../../../data/repos/categories'
import { ledgerRepo } from '../../../data/repos/ledger'
import type { Ledger } from '../../../data/repos/types'
import { transactionRepo } from '../../../data/repos/transactions'
import { walletRepo } from '../../../data/repos/wallets'
import { exportFailureMessage } from './exportMessages'
import type { ExportDataset, ExportLedgerSource } from './exportRows'

/**
 * 匯出預覽的資料查詢（M3.3 匯出，2026-12-03）。
 *
 * 查詢範圍（契約指定）：**個人帳本 + 每一本旅行帳本**都要查。
 * 每一本帳本各查三份資料：交易（日期區間）、錢包、分類；名稱對照用得到。
 *
 * 為什麼要「每本帳本都查」而不是只查個人帳本：
 * `transactionRepo.listByRange(ledgerId, ...)` 的條件是
 * `ledger_id = 帳本 OR visibility_scope = 'couple'`（§4.2.5-4 的刻意放寬），
 * 旅行帳本的交易是 couple 可見，所以只查個人帳本也會混進來；
 * 反過來說，只查個人帳本拿不到旅行帳本的**錢包與分類名稱**（那屬於旅行帳本），
 * 匯出時就會全部變成「未知錢包／其他分類」。因此每本帳本都要查自己的
 * 錢包與分類，交易再依 id 去重（去重在 exportRows.buildExport 內）。
 *
 * 代價：旅行帳本查交易時也會拿到其他帳本的 couple 交易（重複），
 * 由 buildExport 去重吸收；資料量上限仍是 Supabase 單次 1000 列，
 * 範圍太大時預覽會少算——UI 有明確提示使用者縮小範圍。
 */

export type ExportPreviewStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ExportPreviewResult {
  readonly status: ExportPreviewStatus
  readonly dataset: ExportDataset | null
  /** 查詢失敗的中文訊息（含重試指引）；ready 時為 null */
  readonly error: string | null
  /** 重新查詢（錯誤畫面／手動重新整理用） */
  readonly reload: () => void
}

interface PreviewState {
  readonly status: ExportPreviewStatus
  readonly dataset: ExportDataset | null
  readonly error: string | null
}

const IDLE_STATE: PreviewState = { status: 'idle', dataset: null, error: null }

export interface ExportPreviewInput {
  readonly ledger: Ledger
  readonly from: string
  readonly to: string
  readonly viewerUserId: string
  /** 日期範圍不合法時不要查（畫面已經在顯示錯誤） */
  readonly enabled: boolean
}

/** 查一本帳本的三份資料（交易／錢包／分類），彼此獨立所以並行。 */
async function loadLedgerSource(
  ledger: Ledger,
  from: string,
  to: string,
): Promise<ExportLedgerSource> {
  const [transactions, wallets, categories] = await Promise.all([
    transactionRepo.listByRange(ledger.id, from, to),
    walletRepo.listByLedger(ledger.id),
    categoryRepo.listByLedger(ledger.id),
  ])

  return { ledger, transactions, wallets, categories }
}

/** 個人帳本 + 所有旅行帳本。個人帳本放第一個，去重時以它為準。 */
async function loadExportDataset(input: ExportPreviewInput): Promise<ExportDataset> {
  const tripLedgers = await ledgerRepo.listTripLedgers()
  const ledgers: readonly Ledger[] = [input.ledger, ...tripLedgers]

  const sources = await Promise.all(
    ledgers.map((ledger) => loadLedgerSource(ledger, input.from, input.to)),
  )

  return { viewerUserId: input.viewerUserId, sources }
}

export function useExportPreview(input: ExportPreviewInput): ExportPreviewResult {
  const { ledger, from, to, viewerUserId, enabled } = input

  const [state, setState] = useState<PreviewState>(enabled ? { ...IDLE_STATE, status: 'loading' } : IDLE_STATE)
  const [reloadToken, setReloadToken] = useState(0)
  const requestIdRef = useRef(0)

  useEffect(() => {
    // 換範圍或重新查詢時，讓進行中的舊請求作廢（避免慢的舊回應覆蓋新結果）。
    requestIdRef.current += 1
    const requestId = requestIdRef.current

    if (!enabled) {
      setState(IDLE_STATE)
      return
    }

    setState({ status: 'loading', dataset: null, error: null })

    void loadExportDataset({ ledger, from, to, viewerUserId, enabled })
      .then((dataset) => {
        if (requestIdRef.current !== requestId) return
        setState({ status: 'ready', dataset, error: null })
      })
      .catch((caught: unknown) => {
        if (requestIdRef.current !== requestId) return
        setState({
          status: 'error',
          dataset: null,
          error: exportFailureMessage('query', caught),
        })
      })

    return () => {
      // 關閉表單（卸載）或換範圍時，讓這一輪的回應失效，不再 setState。
      requestIdRef.current += 1
    }
  }, [ledger, from, to, viewerUserId, enabled, reloadToken])

  const reload = useCallback(() => {
    setReloadToken((value) => value + 1)
  }, [])

  return { status: state.status, dataset: state.dataset, error: state.error, reload }
}
