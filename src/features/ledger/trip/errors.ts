import { ConflictError } from '../../../data/sync/version'

/**
 * 把未知例外轉成可顯示的中文訊息（PROJECT.md §8：UI 不吞錯）。
 *
 * features/* 不得互相 import（§8 架構紀律 1），所以旅行功能有自己的小工具；
 * 資料層錯誤內容原樣附在後方，方便真機對照 log。
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '未知錯誤'
}

/**
 * 寫入（儲存／刪除）失敗的中文訊息。
 *
 * 樂觀鎖衝突（§6.2）代表另一部裝置剛剛改過同一筆交易：
 * 不能直接覆蓋，也不能叫使用者去讀 version 數字；
 * 請他重新整理拿到新版本後再操作一次。
 */
export function mutationErrorMessage(action: string, error: unknown): string {
  if (error instanceof ConflictError) {
    return `${action}失敗：這筆已被改過，請關閉表單、下拉重新整理後再操作一次。`
  }
  return `${action}失敗：${errorMessage(error)}`
}
