// 為什麼是 'expo-file-system/legacy' 而不是 'expo-file-system'：
// expo-file-system 58（Expo SDK 54 起）的主入口換成 File／Directory 新 API，
// 主入口雖然還「宣告」readAsStringAsync，但那支是 deprecated 警告版，
// 執行時會直接 throw（見 node_modules/expo-file-system/build/legacyWarnings.js）。
// 真正可用的是 legacy 入口，本檔需要的就是它的 readAsStringAsync（base64）。
// 這也是唯一需要的舊 API；其餘一律用新 API 會更好，但契約指定的讀檔方式
// 就是 readAsStringAsync，故在此集中一處使用。
import * as FileSystem from 'expo-file-system/legacy'

import { supabase } from '../supabase'
import type { Attachment, AttachmentRepo, UploadAttachmentInput } from './types'

/**
 * 日曆事件附件 repository（PROJECT.md §6.12 方案 B、§4.2.8、§6.10）。
 *
 * 分工：
 *   - 檔案位元組 → Supabase Storage bucket `calendar-attachments`（私有）
 *   - 中介資料   → public.calendar_event_attachments（見 0004_attachments.sql）
 * 兩邊用 storage_path 對齊，路徑格式固定為 <coupleId>/<eventId>/<uuid>.<ext>；
 * Storage 的 RLS 直接拿第一層資料夾當 couple 邊界（見 0005_storage.sql）。
 *
 * 錯誤處理：一律往上拋，不吞掉（與 src/data/repos/events.ts 一致）。
 * 呼叫方才能顯示「上傳失敗」而不是留一個空白的附件區。
 */

// ---------------------------------------------------------------------------
// 常數
// ---------------------------------------------------------------------------

/** Storage bucket（0005_storage.sql 建立，private）。 */
const BUCKET = 'calendar-attachments'

/** 中介資料表（0004_attachments.sql 建立）。 */
const TABLE = 'calendar_event_attachments'

/** 簽名 URL 預設有效期：60 秒（§6.12 短效、按需下載）。 */
const DEFAULT_SIGNED_URL_TTL_SECONDS = 60

/** 無法從 MIME 或檔名判斷時的副檔名。 */
const FALLBACK_EXTENSION = 'bin'

/** MIME → 副檔名。Storage 主要看 contentType，副檔名只是可讀性。 */
const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
}

/** 手寫 base64 解碼用的字元表（不依賴 atob／Buffer，Hermes 兩者都不保證有）。 */
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// ---------------------------------------------------------------------------
// 資料庫列（snake_case）— 只在這個檔案內出現
// ---------------------------------------------------------------------------

interface AttachmentRow {
  readonly id: string
  readonly couple_id: string
  readonly event_id: string
  readonly owner_id: string
  readonly storage_path: string
  readonly mime: string
  readonly bytes: number
  readonly width: number | null
  readonly height: number | null
  readonly created_at: string
  readonly deleted_at: string | null
}

interface StoragePathRow {
  readonly storage_path: string
}

interface IdRow {
  readonly id: string
}

// ---------------------------------------------------------------------------
// 列 → 領域型別
// ---------------------------------------------------------------------------

function toAttachment(row: AttachmentRow): Attachment {
  return {
    id: row.id,
    coupleId: row.couple_id,
    eventId: row.event_id,
    ownerId: row.owner_id,
    mime: row.mime,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  }
}

// ---------------------------------------------------------------------------
// 共用小工具
// ---------------------------------------------------------------------------

/** 把未知錯誤往上拋；Error 原樣拋（保留 code / details），其餘包成 Error。 */
function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} 必須是 > 0 的整數，收到「${value}」`)
  }
}

function assertOptionalDimension(name: string, value: number | null): void {
  if (value !== null) assertPositiveInteger(name, value)
}

/**
 * 上傳前的本機檢查：契約要求 > 0，這裡先擋一次，
 * 免得跑到一半（已建 couple 查詢、已讀檔）才被資料庫的 check 拒絕。
 */
function assertUploadInput(input: UploadAttachmentInput): void {
  if (input.eventId.length === 0) throw new Error('eventId 不可為空')
  if (input.localUri.length === 0) throw new Error('localUri 不可為空')
  if (input.mime.length === 0) throw new Error('mime 不可為空')
  assertPositiveInteger('bytes', input.bytes)
  assertOptionalDimension('width', input.width)
  assertOptionalDimension('height', input.height)
}

/** 目前登入者的 couple（§4.2.8）。附件屬日曆，日曆是共享資料，一定要有 couple 邊界。 */
async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase.rpc('app_my_couple_id')

  if (error) rethrow(error)

  // rpc 的泛型由資料庫型別推導；本專案沒有 generated types，所以在邊界手動收斂成 string。
  const coupleId = typeof data === 'string' ? data : null
  if (!coupleId) throw new Error('尚未配對：找不到 couple，無法存取共享日曆附件（§4.2.8）')
  return coupleId
}

/** 目前登入者。RLS 的 insert 政策要求 owner_id = auth.uid()，所以必須寫本人。 */
async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法上傳日曆附件')
  return data.user.id
}

// ---------------------------------------------------------------------------
// 路徑與檔名
// ---------------------------------------------------------------------------

/** 取 UUID v4。RN／Hermes 不保證有 globalThis.crypto，沒有就退回本機亂數版本。 */
function randomUuid(): string {
  const webCrypto: Crypto | undefined = globalThis.crypto
  if (webCrypto !== undefined && typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID()
  }
  return fallbackUuid()
}

/**
 * 沒有 crypto.randomUUID 時的替代品。
 *
 * 只用 Math.random：這條路徑存在的唯一目的，是避免同一個 event 內檔名碰撞
 * （Storage 政策不看檔名內容），不是安全用途——真正的權限邊界在 RLS。
 */
function fallbackUuid(): string {
  const hex = '0123456789abcdef'
  let out = ''
  for (let i = 0; i < 36; i += 1) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += '-'
    } else if (i === 14) {
      out += '4'
    } else if (i === 19) {
      // RFC 4122 variant：10xx（8..11）
      out += hex[Math.floor(Math.random() * 4) + 8]
    } else {
      out += hex[Math.floor(Math.random() * 16)]
    }
  }
  return out
}

/** 由 MIME 決定副檔名；不確定就退回本機 URI 的副檔名，再不行用 bin。 */
function extensionFor(mime: string, localUri: string): string {
  const byMime = MIME_EXTENSIONS[mime.toLowerCase()]
  if (byMime !== undefined) return byMime

  const withoutQuery = localUri.split(/[?#]/)[0]
  const lastSegment = withoutQuery.slice(withoutQuery.lastIndexOf('/') + 1)
  const dot = lastSegment.lastIndexOf('.')
  if (dot >= 0) {
    const raw = lastSegment.slice(dot + 1)
    if (/^[a-z0-9]{1,8}$/i.test(raw)) return raw.toLowerCase()
  }
  return FALLBACK_EXTENSION
}

/**
 * Storage 物件路徑：<coupleId>/<eventId>/<uuid>.<ext>。
 *
 * 第一層必須是 couple_id —— 0005_storage.sql 的政策就是拿
 * (storage.foldername(name))[1] 比對 app_my_couple_id()，路徑即權限。
 * 這裡刻意只由一個函式產生路徑，避免別處手拼出對不上的前綴。
 */
function buildStoragePath(
  coupleId: string,
  eventId: string,
  mime: string,
  localUri: string,
): string {
  return `${coupleId}/${eventId}/${randomUuid()}.${extensionFor(mime, localUri)}`
}

// ---------------------------------------------------------------------------
// base64 → 位元組
// ---------------------------------------------------------------------------

/**
 * 把 readAsStringAsync 的 base64 轉成 Uint8Array。
 *
 * 為什麼不用 fetch(uri).arrayBuffer()：React Native 對 file:// URI 的 fetch
 * 行為不可靠（Android 部分 URI 直接失敗、iOS 有時回空 body），§6.12 的
 * 「上傳壓縮版」不能建立在這個不確定性上。
 *
 * 為什麼不用 atob／Buffer：Hermes 不保證有 atob，Buffer 要額外套件；
 * 手寫解碼只有 20 行，且能對壞資料明確報錯。
 */
function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '')
  if (clean.length === 0) throw new Error('本機檔案內容為空：無法上傳附件')

  let padding = 0
  if (clean.endsWith('==')) padding = 2
  else if (clean.endsWith('=')) padding = 1

  const meaningful = clean.length - padding
  if (meaningful % 4 === 1) {
    throw new Error(`base64 長度不合法（${clean.length} 字元）`)
  }

  const byteLength = (meaningful * 6) >> 3
  if (byteLength <= 0) throw new Error('本機檔案內容為空：無法上傳附件')

  const bytes = new Uint8Array(byteLength)
  let buffer = 0
  let bits = 0
  let offset = 0

  for (let i = 0; i < meaningful; i += 1) {
    const index = BASE64_ALPHABET.indexOf(clean.charAt(i))
    if (index < 0) throw new Error(`base64 含非預期字元「${clean.charAt(i)}」`)

    buffer = (buffer << 6) | index
    bits += 6

    if (bits >= 8) {
      bits -= 8
      bytes[offset] = (buffer >> bits) & 0xff
      offset += 1
    }
  }

  if (offset !== byteLength) {
    throw new Error(`base64 解碼長度不符：預期 ${byteLength} bytes，實際 ${offset} bytes`)
  }
  return bytes
}

// ---------------------------------------------------------------------------
// Storage 小工具
// ---------------------------------------------------------------------------

/** 刪除雲端物件並回報失敗訊息；不拋錯（清理流程不該蓋掉真正的錯誤）。 */
async function tryRemoveStorageObject(storagePath: string): Promise<string | null> {
  try {
    const { error } = await supabase.storage.from(BUCKET).remove([storagePath])
    return error === null ? null : error.message
  } catch (error) {
    return toError(error).message
  }
}

/**
 * 中介資料寫入失敗時：先嘗試刪掉剛上傳的物件，再把原始錯誤往上拋。
 *
 * 目的（§6.12）：不要因為「DB 寫失敗」在雲端留下沒有任何人指向的孤兒檔。
 * 清理也失敗時仍以原始錯誤為主因，並在訊息裡帶上清理錯誤與路徑，
 * 讓之後能人工清。
 */
async function throwAfterCleanup(storagePath: string, original: Error): Promise<never> {
  const cleanupError = await tryRemoveStorageObject(storagePath)

  if (cleanupError === null) {
    throw new Error(`附件中介資料寫入失敗，已刪除剛上傳的雲端物件：${original.message}`, {
      cause: original,
    })
  }

  throw new Error(
    `附件中介資料寫入失敗，且雲端物件清理失敗（路徑 ${storagePath}）：${original.message}；清理錯誤：${cleanupError}`,
    { cause: original },
  )
}

/**
 * 讀回雲端路徑。
 *
 * 契約（src/data/repos/types.ts 的 Attachment）刻意不把 storage_path 曝露給
 * UI，所以 createDownloadUrl / remove 只能用自己的 id 再查一次。
 * 查詢一樣受 RLS 限制：看不到的附件＝找不到，不會洩漏存在性。
 */
async function readStoragePath(attachmentId: string): Promise<string> {
  const { data, error } = await supabase
    .from(TABLE)
    .select('storage_path')
    .eq('id', attachmentId)
    .maybeSingle<StoragePathRow>()

  if (error) rethrow(error)
  if (!data) throw new Error(`找不到附件或無權限：${attachmentId}`)
  return data.storage_path
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const attachmentRepo: AttachmentRepo = {
  /**
   * 一次取回多個事件的附件中介資料（列表頁避免 N+1，§6.12 拉取式同步）。
   * 條件：event_id in (...) 且 deleted_at is null（§7.1 軟刪除）。
   * 空陣列入口直接回空陣列：不送一個 `in ()` 的無效查詢。
   */
  async listByEvents(eventIds: readonly string[]): Promise<readonly Attachment[]> {
    if (eventIds.length === 0) return []

    const { data, error } = await supabase
      .from(TABLE)
      .select('*')
      .in('event_id', [...eventIds])
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .returns<AttachmentRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toAttachment)
  },

  /**
   * 上傳壓縮版並寫入中介資料（§6.12 方案 B）。
   *
   * 步驟與失敗處理：
   *   1. 取 couple / 本人 id（RLS 邊界與 owner_id 的來源）
   *   2. 讀本機檔案（base64 → bytes）
   *   3. 上傳到 Storage（upsert: false：路徑含隨機 UUID，不該覆寫）
   *   4. 寫入中介資料；失敗 → 刪掉剛上傳的物件再拋錯（不留孤兒檔）
   *
   * bytes 以「實際解碼出的長度」為準：呼叫方量到的值可能已經過時
   * （例如壓縮後又換了檔案），中介資料應該描述真正存進雲端的那份位元組。
   */
  async upload(input: UploadAttachmentInput): Promise<Attachment> {
    assertUploadInput(input)

    const [coupleId, ownerId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const base64 = await FileSystem.readAsStringAsync(input.localUri, { encoding: 'base64' })
    const bytes = base64ToBytes(base64)
    const storagePath = buildStoragePath(coupleId, input.eventId, input.mime, input.localUri)

    // 明確複製成自己的 ArrayBuffer 再上傳：
    // Uint8Array.buffer 的靜態型別是 ArrayBufferLike（可能是 SharedArrayBuffer），
    // 而 Storage 的 FileBody 只接受 ArrayBuffer / ArrayBufferView；複製一份
    // 同時讓「實際送出的位元組」與 DB 記錄的 bytes 一定一致。
    const payload = new Uint8Array(bytes.byteLength)
    payload.set(bytes)

    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(storagePath, payload.buffer, {
        contentType: input.mime,
        upsert: false,
      })

    if (uploadError) rethrow(uploadError)

    const { data, error: insertError } = await supabase
      .from(TABLE)
      .insert({
        couple_id: coupleId,
        event_id: input.eventId,
        owner_id: ownerId,
        storage_path: storagePath,
        mime: input.mime,
        bytes: bytes.byteLength,
        width: input.width,
        height: input.height,
      })
      .select('*')
      .single<AttachmentRow>()

    if (insertError) {
      return throwAfterCleanup(storagePath, toError(insertError))
    }
    if (!data) {
      return throwAfterCleanup(storagePath, new Error('資料庫未回傳附件資料'))
    }

    return toAttachment(data)
  },

  /**
   * 取短效簽名 URL（§6.12 對方打開事件時才下載）。
   * 呼叫方負責快取：同一附件在 TTL 內重複下載不該每次重簽。
   */
  async createDownloadUrl(
    attachment: Attachment,
    expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
  ): Promise<string> {
    assertPositiveInteger('expiresInSeconds', expiresInSeconds)

    const storagePath = await readStoragePath(attachment.id)

    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(storagePath, expiresInSeconds)

    if (error) rethrow(error)
    if (!data || data.signedUrl.length === 0) {
      throw new Error(`取得附件下載 URL 失敗：${attachment.id}`)
    }
    return data.signedUrl
  },

  /**
   * 刪除雲端物件並軟刪除中介資料（§6.12「刪事件時一併刪雲端」的 app 半邊）。
   *
   * 順序刻意是「先 Storage、後 DB」：
   *   - Storage 失敗就往上拋，中介資料保持可用 → 使用者可重試，不會出現
   *     「列表看不到、檔案卻還在」的狀態。
   *   - 物件本來就不存在（Storage remove 對不存在的路徑不算錯誤）時，
   *     仍照常軟刪除中介資料，避免殘留一列永遠指不到檔案的附件。
   */
  async remove(id: string): Promise<void> {
    const storagePath = await readStoragePath(id)

    const { error: storageError } = await supabase.storage.from(BUCKET).remove([storagePath])
    if (storageError) rethrow(storageError)

    const { data, error } = await supabase
      .from(TABLE)
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .select('id')
      .returns<IdRow[]>()

    if (error) rethrow(error)
    if (!data || data.length === 0) {
      throw new Error(`刪除附件失敗：找不到附件或無權限（${id}）`)
    }
  },
}
