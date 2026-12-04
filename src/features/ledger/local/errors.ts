import { ConflictError } from '../../../data/sync/version'

/**
 * 把例外轉成看得懂的中文訊息（PROJECT.md §8：UI 不吞錯，也不把英文丟給使用者）。
 *
 * 只在介面層使用；底層訊息附在後方，方便在真機 log 對照。
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'string') {
    return error
  }
  return '未知錯誤'
}

/** 版本衝突的統一說法；畫面與測試都以此為準。 */
export const CONFLICT_MESSAGE = '這筆已被改過，請重新整理'

/**
 * 寫入（新增／修改／刪除／歸檔）失敗的訊息。
 *
 * 樂觀鎖衝突（§6.2）要翻成「請重新整理」，而不是叫使用者去看 version 數字：
 * 版本衝突代表另一邊剛剛動過同一筆資料，重試前必須先拿到新的版本。
 * 這裡不自動覆蓋、也不假裝成功，只把狀態誠實告訴使用者。
 */
export function mutationErrorMessage(action: string, error: unknown): string {
  if (error instanceof ConflictError) {
    return `${action}失敗：${CONFLICT_MESSAGE}。`
  }
  return `${action}失敗：${errorMessage(error)}`
}
