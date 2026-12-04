import { formatFileSize } from './format'

/**
 * 附件錯誤的分類（PROJECT.md §6.12 附件方案 B、§8：UI 不吞錯）。
 *
 * 為什麼要分類而不是只拋原始訊息：使用者要看到的是「權限被拒」「檔案太大」
 * 「網絡失敗」三種可採取行動的原因，不是 Supabase 的英文錯誤字串。
 *
 * - permission：相簿／相機權限被拒，或伺服器拒絕寫入（401／403、RLS）
 * - too-large：壓縮後仍超過上傳上限，或伺服器回 413
 * - network：連線失敗、逾時、DNS／socket 錯誤
 * - compress：本機壓縮、讀取檔案大小失敗
 * - unknown：其餘未預期錯誤（附原始訊息方便追查）
 */

export type AttachmentErrorKind =
  | 'permission'
  | 'too-large'
  | 'network'
  | 'compress'
  | 'unknown'

export class AttachmentError extends Error {
  readonly kind: AttachmentErrorKind

  constructor(kind: AttachmentErrorKind, message: string) {
    super(message)
    this.name = 'AttachmentError'
    this.kind = kind
  }
}

/** 使用者拒絕授權時的可讀原因；`canAskAgain` 決定要不要請他去系統設定。 */
export function permissionDeniedMessage(canAskAgain: boolean): string {
  return canAskAgain
    ? '尚未取得權限：請在系統提示中選擇「允許」後再試一次。'
    : '權限已被拒絕：請到系統設定 → LoveHouse，開啟相機／相片權限後再試一次。'
}

/** 上傳大小上限（見 compress.ts）：超過就當「檔案太大」，不要把 20 MB 原圖送上去。 */
export function tooLargeMessage(bytes: number, limit: number): string {
  return `相片太大：壓縮後仍有 ${formatFileSize(bytes)}，上限是 ${formatFileSize(
    limit,
  )}。請換一張相片或先裁剪。`
}

const NETWORK_HINTS: readonly RegExp[] = [
  /network request failed/i,
  /network error/i,
  /failed to fetch/i,
  /fetch failed/i,
  /timeout/i,
  /timed out/i,
  /offline/i,
  /econnreset/i,
  /econnrefused/i,
  /enotfound/i,
  /socket hang up/i,
  /connection (?:reset|refused|closed)/i,
]

const PERMISSION_HINTS: readonly RegExp[] = [
  /row-level security/i,
  /permission denied/i,
  /permission/i,
  /unauthori[sz]ed/i,
  /not authenticated/i,
  /invalid (?:jwt|claim)/i,
  /access denied/i,
  /forbidden/i,
]

const TOO_LARGE_HINTS: readonly RegExp[] = [
  /payload too large/i,
  /entity too large/i,
  /object too large/i,
  /file (?:is )?too large/i,
  /exceeded the maximum allowed size/i,
  /maximum.*size/i,
]

function rawMessage(caught: unknown): string {
  if (caught instanceof Error) return caught.message
  if (typeof caught === 'string') return caught
  return '未知錯誤'
}

/** 從 Supabase／fetch 的錯誤物件挖出 HTTP 狀態碼；沒有就回 null。 */
function httpStatusOf(caught: unknown): number | null {
  if (typeof caught !== 'object' || caught === null) return null

  const record = caught as Record<string, unknown>
  for (const key of ['statusCode', 'status', 'status_code']) {
    const candidate = record[key]
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
  }
  return null
}

/**
 * 把任何例外轉成 AttachmentError。
 *
 * 上傳是由資料層（attachmentRepo）執行，它的錯誤形狀不屬於介面層管轄，
 * 所以這裡用「狀態碼 + 訊息特徵」做保守分類；認不出來就保留原始訊息，
 * 不假裝知道原因。
 */
export function classifyAttachmentError(
  caught: unknown,
  kindIfUnknown: AttachmentErrorKind = 'unknown',
): AttachmentError {
  if (caught instanceof AttachmentError) return caught

  const status = httpStatusOf(caught)
  const raw = rawMessage(caught)

  if (status === 413 || TOO_LARGE_HINTS.some((pattern) => pattern.test(raw))) {
    return new AttachmentError('too-large', '相片太大，伺服器不接受這個檔案。請換一張或先裁剪。')
  }

  if (status === 401 || status === 403 || PERMISSION_HINTS.some((pattern) => pattern.test(raw))) {
    return new AttachmentError(
      'permission',
      '沒有權限存取相片（可能未登入或已登出）。請重新登入後再試。',
    )
  }

  if (NETWORK_HINTS.some((pattern) => pattern.test(raw))) {
    return new AttachmentError('network', '網絡連線失敗：請檢查網絡後再試一次。')
  }

  return new AttachmentError(kindIfUnknown, `相片操作失敗：${raw}`)
}

/** 介面層唯一需要的轉換：任何例外 → 一句可顯示的中文。 */
export function attachmentErrorMessage(caught: unknown): string {
  return classifyAttachmentError(caught).message
}
