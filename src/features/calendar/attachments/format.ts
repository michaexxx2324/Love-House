/**
 * 附件相關的顯示文字（PROJECT.md §4.1「註釋＋附件」、N6 文字集中）。
 *
 * 相片數量、檔案大小這些字串集中在這裡，JSX 不自己拼；
 * 之後要改圖示或大小單位只動這一個檔案。
 */

/** 事件列上的相片數量標記，例如「📷 2」。 */
export function formatPhotoCount(count: number): string {
  return `📷 ${count}`
}

/** 給螢幕閱讀器用的相片數量描述。 */
export function formatPhotoCountLabel(count: number): string {
  return count === 0 ? '沒有相片' : `${count} 張相片`
}

/** 位元組轉成好讀的大小；< 1 MB 用 KB，其餘用 MB。 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'

  const kilobytes = bytes / 1024
  if (kilobytes < 1024) return `${Math.max(1, Math.round(kilobytes))} KB`

  return `${(kilobytes / 1024).toFixed(1)} MB`
}
