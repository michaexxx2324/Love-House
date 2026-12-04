import { attachmentRepo as repository } from '../../../data/repos/attachments'
import type { AttachmentRepo } from '../../../data/repos/types'

/**
 * 附件 repository 的唯一入口（PROJECT.md §8 架構紀律 2：畫面只能經 data/repos 存取資料）。
 *
 * 為什麼要多這一層：
 * 1. `AttachmentRepo` 契約定義在 src/data/repos/types.ts，這裡用型別把它釘住；
 *    同伴的實作若偏離契約，會在這裡就編譯失敗，而不是在畫面深處才爆。
 * 2. 介面層（EventForm、useEventAttachments）只 import 這一個檔，
 *    之後資料層改檔名或加包裝時只需要改這裡。
 *
 * 註：`src/data/repos/attachments.ts` 由同伴同時開發；在它出現之前，
 * 這個 import 會讓 `tsc --noEmit` 報「找不到模組」，那是預期中的暫時錯。
 */

export const attachmentRepo: AttachmentRepo = repository
