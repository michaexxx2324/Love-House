import { formatMoney } from './format'

/**
 * 審計紀錄的顯示摘要（PROJECT.md §7.3-3）。
 *
 * `audit_logs.before`／`after` 是 jsonb 快照，內容由寫入端決定：
 * - 目前 transactions repo 寫入的是**領域物件**（camelCase：amountMinor、categoryId…）。
 * - 資料庫若由觸發器或人工補寫，欄位可能是 **snake_case**（amount_minor、category_id…）。
 * 因此這裡兩種鍵名都讀，先 snake_case 再 camelCase，避免摘要因鍵名寫法而空白。
 *
 * 只比對四個對使用者有意義的欄位：金額、分類、備註、日期。
 * 其他欄位（錢包、分攤、版本…）不在摘要範圍，遇到時標「沒有這四項的變更」，
 * 不假裝沒有修改。
 */

export type AuditChangeField = 'amount' | 'category' | 'note' | 'date'

export interface AuditFieldChange {
  readonly field: AuditChangeField
  readonly label: string
  readonly before: string
  readonly after: string
}

export type AuditChangeKind =
  | 'created'
  | 'deleted'
  | 'changed'
  | 'no-tracked-change'
  | 'unreadable'

export interface AuditChangeSummary {
  readonly kind: AuditChangeKind
  readonly changes: readonly AuditFieldChange[]
}

export interface AuditSummaryOptions {
  /** 快照裡沒有 currency 時用來顯示金額的幣別 */
  readonly currency: string
  /** category id → 顯示名稱；未提供時用中性說法（未分類／未知分類） */
  readonly categoryLabel?: (categoryId: string | null) => string
}

const EMPTY_TEXT = '（無）'

interface SnapshotFields {
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly categoryId: string | null
  readonly note: string | null
  readonly occurredOn: string | null
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 先讀 snake_case，沒有再讀 camelCase（見檔頭說明）。 */
function readField(
  snapshot: Readonly<Record<string, unknown>>,
  snakeCase: string,
  camelCase: string,
): unknown {
  return snakeCase in snapshot ? snapshot[snakeCase] : snapshot[camelCase]
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function normalize(snapshot: Readonly<Record<string, unknown>>): SnapshotFields {
  const amountMinor = readField(snapshot, 'amount_minor', 'amountMinor')
  return {
    amountMinor:
      typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : null,
    currency: stringOrNull(readField(snapshot, 'currency', 'currency')),
    categoryId: stringOrNull(readField(snapshot, 'category_id', 'categoryId')),
    note: stringOrNull(readField(snapshot, 'note', 'note')),
    occurredOn: stringOrNull(readField(snapshot, 'occurred_on', 'occurredOn')),
  }
}

function defaultCategoryLabel(categoryId: string | null): string {
  return categoryId === null ? '未分類' : '（未知分類）'
}

function formatAmount(
  amountMinor: number | null,
  snapshotCurrency: string | null,
  fallbackCurrency: string,
): string {
  if (amountMinor === null) return EMPTY_TEXT
  // 未知幣別會讓 formatMoney 拋錯；顯示原始最小單位比讓整個表單崩掉好。
  try {
    return formatMoney(amountMinor, snapshotCurrency ?? fallbackCurrency)
  } catch {
    return String(amountMinor)
  }
}

function formatNote(note: string | null): string {
  return note === null || note.length === 0 ? EMPTY_TEXT : note
}

/**
 * 把一筆審計紀錄的 before／after 轉成畫面可讀的摘要。
 *
 * - `after === null` → 刪除
 * - `before === null` → 建立
 * - 兩邊都不是物件 → unreadable（不猜內容）
 * - 沒有任何上述四個欄位的變更 → no-tracked-change
 */
export function summariseAuditChange(
  before: unknown,
  after: unknown,
  options: AuditSummaryOptions,
): AuditChangeSummary {
  if (after === null) return { kind: 'deleted', changes: [] }

  if (!isRecord(after)) return { kind: 'unreadable', changes: [] }
  const afterFields = normalize(after)

  if (before === null) return { kind: 'created', changes: [] }
  if (!isRecord(before)) return { kind: 'unreadable', changes: [] }
  const beforeFields = normalize(before)

  const categoryLabel = options.categoryLabel ?? defaultCategoryLabel
  const changes: AuditFieldChange[] = []

  if (beforeFields.amountMinor !== afterFields.amountMinor) {
    changes.push({
      field: 'amount',
      label: '金額',
      before: formatAmount(beforeFields.amountMinor, beforeFields.currency, options.currency),
      after: formatAmount(afterFields.amountMinor, afterFields.currency, options.currency),
    })
  }

  if (beforeFields.categoryId !== afterFields.categoryId) {
    changes.push({
      field: 'category',
      label: '分類',
      before: categoryLabel(beforeFields.categoryId),
      after: categoryLabel(afterFields.categoryId),
    })
  }

  if (beforeFields.note !== afterFields.note) {
    changes.push({
      field: 'note',
      label: '備註',
      before: formatNote(beforeFields.note),
      after: formatNote(afterFields.note),
    })
  }

  if (beforeFields.occurredOn !== afterFields.occurredOn) {
    changes.push({
      field: 'date',
      label: '日期',
      before: beforeFields.occurredOn ?? EMPTY_TEXT,
      after: afterFields.occurredOn ?? EMPTY_TEXT,
    })
  }

  return changes.length === 0
    ? { kind: 'no-tracked-change', changes: [] }
    : { kind: 'changed', changes }
}

/** 「金額：HKD 100.00 → HKD 120.00」 */
export function formatAuditChangeLine(change: AuditFieldChange): string {
  return `${change.label}：${change.before} → ${change.after}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * 審計時間：本地時區的 `YYYY-MM-DD HH:mm`。
 *
 * 格式壞掉時原樣顯示，不讓一筆壞資料讓整個紀錄區塊消失。
 */
export function formatAuditTimestamp(at: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return at
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  )
}
