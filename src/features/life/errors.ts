import { ConflictError } from '../../data/sync/version'

/**
 * 把例外轉成看得懂的中文訊息（PROJECT.md §8：UI 不吞錯，也不把英文丟給使用者）。
 *
 * 與 features/ledger/local/errors.ts 同一套說法；因為 §8 架構紀律 1
 * 規定 features/* 不得互相 import，所以生活中文訊息留在自己這一層。
 */

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '未知錯誤'
}

/** 版本衝突的統一說法（§6.2）；畫面與測試都以此為準。 */
export const CONFLICT_MESSAGE = '這筆已被改過，請重新整理'

/**
 * 寫入（新增／修改／勾選／刪除）失敗的訊息。
 *
 * 版本衝突代表另一邊剛剛動過同一筆資料，重試前必須先拿到新的版本；
 * 不自動覆蓋、也不假裝成功。
 */
export function mutationErrorMessage(action: string, error: unknown): string {
  if (error instanceof ConflictError) {
    return `${action}失敗：${CONFLICT_MESSAGE}。`
  }
  return `${action}失敗：${errorMessage(error)}`
}
