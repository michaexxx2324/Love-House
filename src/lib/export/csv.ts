import type { TransactionKind } from '../../data/repos/types'
import type { Attribution } from '../report/attribution'
import { exponentOf } from '../currency'
import { minorToDecimal } from '../money'

/**
 * 匯出 CSV（M3.3 匯出，2026-12-03）。
 *
 * 為什麼是 CSV 而不是 xlsx：
 * - CSV 可以直接用 Excel／Numbers／Google Sheets 開，也可以直接分享到 WhatsApp。
 * - xlsx 需要第三方套件（SheetJS 在 RN 上要處理 base64），風險與體積都不值得。
 *
 * 為什麼開頭要加 BOM：Excel 在 Windows／Mac 上若沒有 BOM，會把 UTF-8 中文
 * 顯示成亂碼。加上 `\uFEFF` 是最簡單的解法。
 */

export interface ExportRow {
  readonly occurredOn: string
  readonly kind: TransactionKind
  /** 帳本名稱（個人帳本 / 旅行名稱） */
  readonly ledgerName: string
  readonly walletName: string
  readonly categoryName: string | null
  readonly note: string | null
  /** 原幣金額（最小單位）。轉帳為帶正負號的腿。 */
  readonly amountMinor: number
  readonly currency: string
  readonly fxRate: number
  /** 依分攤規則算出的「我的份額」（最小單位，結算幣別） */
  readonly shareMinor: number
  /**
   * 「我的份額」的幣別（結算幣別）。
   * 不一定等於 `currency`：例如 JPY 錢包（0 位小數）記帳、但結算幣別是 HKD（2 位），
   * 這時 shareMinor 要用 HKD 的小數位，否則會少兩個零。
   */
  readonly shareCurrency?: string
  readonly attribution: Attribution
  readonly ocrStatus: string
}

const HEADERS = [
  '日期',
  '類型',
  '帳本',
  '錢包',
  '分類',
  '備註',
  '金額',
  '幣別',
  '匯率',
  '我的份額',
  '共同/私人',
  '狀態',
] as const

const KIND_LABELS: Record<TransactionKind, string> = {
  expense: '支出',
  income: '收入',
  transfer: '轉帳',
}

/** CSV 轉義：含逗號、引號、換行時用雙引號包起來，內部引號加倍（RFC 4180）。 */
export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

/**
 * 匯出用的金額字串：固定小數位（HKD → 120.00、JPY → 1500）。
 * 刻意不加千分位，因為 CSV 裡的數字要能直接被 Excel 當數值加總。
 */
function amountText(minor: number, currency: string): string {
  let exponent = 2
  try {
    exponent = exponentOf(currency)
  } catch {
    exponent = 2
  }
  return minorToDecimal(minor, currency).toFixed(exponent)
}

export function buildCsv(rows: readonly ExportRow[]): string {
  const lines: string[] = [HEADERS.map(escapeCsvField).join(',')]

  for (const row of rows) {
    const fields = [
      row.occurredOn,
      KIND_LABELS[row.kind] ?? row.kind,
      row.ledgerName,
      row.walletName,
      row.categoryName ?? '未分類',
      row.note ?? '',
      amountText(row.amountMinor, row.currency),
      row.currency,
      String(row.fxRate),
      amountText(row.shareMinor, row.shareCurrency ?? row.currency),
      row.attribution === 'shared' ? '共同' : '私人',
      row.ocrStatus === 'recognized' ? 'OCR 未確認' : '已確認',
    ]
    lines.push(fields.map(escapeCsvField).join(','))
  }

  // BOM + CRLF：Excel 對 CRLF 的相容性最好。
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/** 匯出檔名：lovehouse-2026-01-01-2026-03-31.csv */
export function buildFileName(fromDateKey: string, toDateKey: string): string {
  return `lovehouse-${fromDateKey}-${toDateKey}.csv`
}
