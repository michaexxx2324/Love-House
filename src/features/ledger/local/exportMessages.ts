/**
 * 匯出流程的中文訊息（M3.3 匯出，2026-12-03）。
 *
 * 為什麼集中在這裡：匯出有三個會失敗的階段（查詢、寫檔、分享），
 * 使用者要能從訊息知道「哪一步壞了、可以怎麼做」，
 * 而不是看到英文的 exception。這裡全部是純函式，可直接單元測試。
 */

export type ExportFailureStage = 'query' | 'write' | 'share'

/** 取錯誤的細節文字；非 Error 的字串也照收，不吞掉。 */
export function detailOf(caught: unknown): string {
  if (caught instanceof Error) {
    const message = caught.message.trim()
    return message.length === 0 ? caught.name : message
  }
  if (typeof caught === 'string') {
    const trimmed = caught.trim()
    return trimmed.length === 0 ? '未知錯誤' : trimmed
  }
  return '未知錯誤'
}

/** 各階段失敗的中文訊息（含重試指引），detail 接在後面方便對 log。 */
export function exportFailureMessage(stage: ExportFailureStage, caught: unknown): string {
  const detail = detailOf(caught)
  switch (stage) {
    case 'query':
      return `查詢交易失敗：${detail}。請確認網路後按「重試」。`
    case 'write':
      return `寫入 CSV 檔失敗：${detail}。請確認裝置儲存空間後重試。`
    case 'share':
      return `開啟分享失敗：${detail}。請再按一次「匯出」重試。`
  }
}

/**
 * 平台不支援系統分享（例如 Web）時的說明。
 *
 * 刻意講清楚「不能靜默失敗」：Web 上 Sharing.isAvailableAsync() 回 false，
 * 使用者若只看到按鈕沒反應會以為壞掉，所以這裡明說要在 App 內匯出。
 */
export const SHARING_UNAVAILABLE_MESSAGE =
  '這個平台不支援系統分享（例如在瀏覽器開啟時），所以無法把 CSV 交給你。請改用 iOS／Android App 匯出。'

/** 範圍內沒有交易時的提示（仍讓使用者調整範圍，不算錯誤）。 */
export const EMPTY_RANGE_MESSAGE = '這個日期範圍沒有可匯出的交易，請調整「從」「到」或改用其他快速選項。'
