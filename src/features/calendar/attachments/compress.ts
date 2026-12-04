import { File } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import type { ImageManipulatorContext, ImageRef } from 'expo-image-manipulator'

import { AttachmentError, tooLargeMessage } from './errors'

/**
 * 上傳前的相片壓縮（PROJECT.md §6.12 附件方案 B）。
 *
 * 方案 B 的約定：
 * - 原圖只留在這部手機，不上傳；
 * - 上傳的是壓縮版：最長邊 1600px、JPEG 品質 0.7；
 * - 對方打開事件時才下載（見 useEventAttachments）。
 *
 * 為什麼要在「解碼時」就限制尺寸（maxWidth／maxHeight）：
 * 現代手機的相片是 4,000～8,000px，先整張解碼再縮小會吃爆記憶體，
 * 在舊 Android 上會直接閃退。maxWidth／maxHeight 讓原生層邊解碼邊降採樣。
 * 之後仍會再檢查一次最長邊，並在需要時明確 resize，
 * 所以即使某個平台忽略 maxWidth／maxHeight，輸出尺寸仍然正確。
 */

/** 最長邊上限（px），見 PROJECT.md §6.12。 */
export const MAX_LONGEST_SIDE = 1600

/** JPEG 壓縮品質 0–1。 */
export const JPEG_QUALITY = 0.7

/** 壓縮版一律轉 JPEG，MIME 固定。 */
export const UPLOAD_MIME = 'image/jpeg'

/**
 * 上傳硬上限。
 *
 * PROJECT.md §6.12 的目標是每張 ≤ 300 KB，但那是「省流量」的目標，不是規格；
 * 1600px／q0.7 的實拍相片可能略高於 300 KB，若當成硬性拒絕會讓正常相片上傳不了。
 * 這裡只擋真正荒謬的檔案（例如壓縮流程失效、送出原圖），把它歸類成「檔案太大」，
 * 讓介面能給出可採取行動的中文原因。
 */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

export interface CompressedImage {
  /** 壓縮後檔案的 file:// URI（在快取目錄） */
  readonly uri: string
  readonly mime: string
  readonly bytes: number
  readonly width: number
  readonly height: number
}

function detailOf(caught: unknown): string {
  if (caught instanceof Error) return caught.message
  if (typeof caught === 'string') return caught
  return '未知錯誤'
}

/** 壓縮後檔案大小；讀不到就視為錯誤，不送一個「大小不明」的檔案上去。 */
function readCompressedSize(uri: string): number {
  const size = new File(uri).size
  if (!Number.isFinite(size) || size <= 0) {
    throw new AttachmentError('compress', '讀不到壓縮後相片的大小，請重新選擇相片。')
  }
  return Math.round(size)
}

/**
 * 把相片壓成可上傳的版本。
 *
 * 失敗一律拋 AttachmentError（kind = 'compress' 或 'too-large'），
 * 呼叫方用 attachmentErrorMessage 轉成中文顯示，不需要自己判斷錯誤形狀。
 */
export async function compressForUpload(uri: string): Promise<CompressedImage> {
  const source = uri.trim()
  if (source.length === 0) {
    throw new AttachmentError('compress', '相片檔案路徑無效，請重新選擇相片。')
  }

  const contexts: ImageManipulatorContext[] = []
  const images: ImageRef[] = []

  try {
    // 1) 邊解碼邊降採樣，避免整張高解析度相片進記憶體。
    const loadContext = ImageManipulator.manipulate(source, {
      maxWidth: MAX_LONGEST_SIDE,
      maxHeight: MAX_LONGEST_SIDE,
    })
    contexts.push(loadContext)

    let image = await loadContext.renderAsync()
    images.push(image)

    // 2) 保險：平台若忽略 maxWidth／maxHeight，這裡仍把最長邊縮到 1600。
    const longestSide = Math.max(image.width, image.height)
    if (longestSide > MAX_LONGEST_SIDE) {
      const scale = MAX_LONGEST_SIDE / longestSide
      const resizeContext = ImageManipulator.manipulate(image)
      contexts.push(resizeContext)

      image = await resizeContext
        .resize({
          width: Math.max(1, Math.round(image.width * scale)),
          height: Math.max(1, Math.round(image.height * scale)),
        })
        .renderAsync()
      images.push(image)
    }

    // 3) 輸出 JPEG 0.7，並以檔案系統的實際大小為準（不估算）。
    const saved = await image.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG })
    const bytes = readCompressedSize(saved.uri)

    if (bytes > MAX_UPLOAD_BYTES) {
      throw new AttachmentError('too-large', tooLargeMessage(bytes, MAX_UPLOAD_BYTES))
    }

    return {
      uri: saved.uri,
      mime: UPLOAD_MIME,
      bytes,
      width: saved.width,
      height: saved.height,
    }
  } catch (caught) {
    if (caught instanceof AttachmentError) throw caught
    throw new AttachmentError('compress', `相片壓縮失敗：${detailOf(caught)}`)
  } finally {
    // 原生影像與 context 佔的是影像記憶體，不放會被 GC 拖很久。
    for (const image of images) {
      try {
        image.release()
      } catch {
        // 已釋放或不支援釋放都不影響結果。
      }
    }
    for (const context of contexts) {
      try {
        context.release()
      } catch {
        // 同上。
      }
    }
  }
}
