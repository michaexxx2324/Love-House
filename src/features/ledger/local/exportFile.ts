import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

import type { ExportRow } from '../../../lib/export/csv'
import { buildCsv, buildFileName } from '../../../lib/export/csv'

/**
 * 匯出檔案的「副作用」層（M3.3 匯出，2026-12-03）。
 *
 * 為什麼與純函式分開：這裡 import 了 expo-file-system 與 expo-sharing，
 * 在 Node（vitest）環境載入不到原生模組，所以測試只覆蓋
 * exportRange／exportRows／exportMessages，這一層靠型別與手動驗證。
 *
 * ## expo-file-system 在 SDK 58 的寫檔方式（重要）
 *
 * SDK 58（expo-file-system ~58.0.16）預設匯出的是**新版 API**：
 * `File` / `Directory` / `Paths`，寫檔是 `file.write(content)`（非同步、覆蓋寫入）。
 * 舊的 `FileSystem.writeAsStringAsync(uri, content, { encoding: ... })` 已移到
 * `expo-file-system/legacy`，直接從套件根 import 拿不到。
 * 附件上傳（features/calendar/attachments/compress.ts）用的也是新版 `File`，
 * 這裡保持一致，不混用 legacy API。
 *
 * 實作細節：
 * - 目錄用 `Paths.cache`（可由系統清除，適合一次性的分享檔）。
 * - 檔名用 lib/export/csv 的 buildFileName（契約指定）。
 * - `write` 在兩個平台上都會建立不存在的檔案、覆蓋已存在的檔案，
 *   所以不必先 create()；寫完用 `file.size` 確認真的有內容。
 * - 檔案刻意留在 cache：分享面板（尤其 Android 的 chooser）可能在 shareAsync
 *   回傳後才真正讀取 content URI，立刻刪掉有機會分享失敗。cache 由系統回收。
 */

/** 分享 CSV 的參數（契約指定）。 */
export const CSV_SHARE_OPTIONS = {
  mimeType: 'text/csv',
  dialogTitle: '匯出交易紀錄',
  UTI: 'public.comma-separated-values-text',
} as const

export interface WrittenExport {
  /** 分享用的 file:// URI（在 cache 目錄） */
  readonly uri: string
  readonly fileName: string
  readonly bytes: number
  readonly rowCount: number
}

/**
 * 把 CSV 寫到 cache 目錄，回傳可分享的 URI。
 *
 * 失敗一律往上拋（原始錯誤），由 ExportSheet 用
 * exportFailureMessage('write', caught) 轉成中文，維持「錯誤只在一處翻譯」。
 */
export async function writeExportCsv(
  rows: readonly ExportRow[],
  fromDateKey: string,
  toDateKey: string,
): Promise<WrittenExport> {
  const fileName = buildFileName(fromDateKey, toDateKey)
  const csv = buildCsv(rows)

  const file = new File(Paths.cache, fileName)
  await file.write(csv)

  const bytes = file.size
  if (!Number.isFinite(bytes) || bytes <= 0) {
    // 寫入「成功」但檔案是空的：不假裝完成，讓使用者看到可重試的錯誤。
    throw new Error('寫入後的檔案大小為 0，請重試')
  }

  return { uri: file.uri, fileName, bytes, rowCount: rows.length }
}

/** 這個平台能不能開系統分享面板（Web 通常 false）。 */
export function isSharingAvailable(): Promise<boolean> {
  return Sharing.isAvailableAsync()
}

/** 開啟系統分享面板；參數固定為 CSV。失敗往上拋，由畫面翻成中文。 */
export function shareCsvFile(uri: string): Promise<void> {
  return Sharing.shareAsync(uri, CSV_SHARE_OPTIONS)
}
