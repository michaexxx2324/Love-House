/**
 * 把未知的例外轉成可顯示的中文訊息（PROJECT.md §8：UI 不吞錯）。
 *
 * 只在介面層使用；資料層的錯誤內容原樣附在後方，方便你在真機上看 log 對照。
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
