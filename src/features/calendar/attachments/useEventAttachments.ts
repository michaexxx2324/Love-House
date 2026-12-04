import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { Attachment } from '../../../data/repos/types'
import type { CompressedImage } from './compress'
import { attachmentErrorMessage, AttachmentError, classifyAttachmentError } from './errors'
import { attachmentRepo } from './repo'

/**
 * 事件附件的資料層（PROJECT.md §6.12 附件方案 B）。
 *
 * 三個核心約束：
 * 1. **一次查完，避免 N+1**：傳入一組 eventId，只呼叫一次 `listByEvents`，
 *    月視圖用 `countByEvent` 顯示 📷 數量，不需要每個事件各查一次。
 * 2. **按需才要下載網址**：清單階段只拿中介資料（誰、哪個事件、幾張、大小）。
 *    只有使用者真的打開事件、看到縮圖時才呼叫 `createDownloadUrl`；
 *    簽名網址在記憶體快取（同一附件不重複請求，且快取時間短於網址有效期）。
 * 3. **不一次下載所有相片**：`ensureUrl` 只回傳網址，真正的圖片下載由
 *    Image 元件在縮圖出現時才發生。
 *
 * 錯誤處理：一律轉成 AttachmentError／中文訊息往上拋，不吞掉。
 */

/** 簽名網址有效期（秒）。 */
const DOWNLOAD_URL_TTL_SECONDS = 600

/**
 * 本地快取時間：比網址有效期短 60 秒，避免拿到「剛好過期」的網址。
 * 過期後再要一次新網址，這是必要的重複，不算違反「同一附件不重複要 URL」。
 */
const DOWNLOAD_URL_REUSE_MS = (DOWNLOAD_URL_TTL_SECONDS - 60) * 1000

export type EventAttachmentsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface UseEventAttachmentsResult {
  readonly status: EventAttachmentsStatus
  /** 重新整理中（已有資料，不清空畫面） */
  readonly refreshing: boolean
  readonly error: string | null
  readonly attachmentsByEvent: ReadonlyMap<string, readonly Attachment[]>
  readonly attachmentsFor: (eventId: string) => readonly Attachment[]
  /** 月視圖用：某事件有幾張相片；尚未載入時為 0。 */
  readonly countByEvent: (eventId: string) => number
  readonly reload: () => void
  /** 已快取的簽名網址；沒有就回 null（不會觸發請求）。 */
  readonly urlFor: (attachmentId: string) => string | null
  readonly isUrlLoading: (attachmentId: string) => boolean
  readonly urlErrorFor: (attachmentId: string) => string | null
  /** 使用者真的要看時才呼叫；同一附件只會請求一次。 */
  readonly ensureUrl: (attachment: Attachment) => Promise<string>
  /** 上傳壓縮版並寫入中介資料；成功後清單會自動更新。 */
  readonly upload: (eventId: string, image: CompressedImage) => Promise<Attachment>
  /** 刪除雲端物件與中介資料；成功後清單與網址快取會自動更新。 */
  readonly remove: (attachment: Attachment) => Promise<void>
}

interface AttachmentsState {
  readonly status: EventAttachmentsStatus
  readonly byEvent: ReadonlyMap<string, readonly Attachment[]>
  readonly error: string | null
  readonly refreshing: boolean
}

interface CachedUrl {
  readonly url: string
  readonly expiresAt: number
}

const EMPTY_BY_EVENT: ReadonlyMap<string, readonly Attachment[]> = new Map()
const EMPTY_URLS: ReadonlyMap<string, string> = new Map()
const EMPTY_IDS: ReadonlySet<string> = new Set()

const INITIAL_STATE: AttachmentsState = {
  status: 'idle',
  byEvent: EMPTY_BY_EVENT,
  error: null,
  refreshing: false,
}

/** 只保留未刪除的中介資料，依事件分組並固定排序（建立時間新到舊不影響縮圖列，用早到早）。 */
function groupByEvent(list: readonly Attachment[]): ReadonlyMap<string, readonly Attachment[]> {
  const grouped = new Map<string, readonly Attachment[]>()

  for (const attachment of list) {
    if (attachment.deletedAt !== null) continue
    const current = grouped.get(attachment.eventId) ?? []
    grouped.set(attachment.eventId, [...current, attachment])
  }

  for (const [eventId, items] of grouped) {
    grouped.set(
      eventId,
      [...items].sort((left, right) => {
        if (left.createdAt === right.createdAt) return left.id.localeCompare(right.id)
        return left.createdAt.localeCompare(right.createdAt)
      }),
    )
  }

  return grouped
}

function withUrlRemoved(
  previous: ReadonlyMap<string, string>,
  attachmentId: string,
): ReadonlyMap<string, string> {
  if (!previous.has(attachmentId)) return previous
  const next = new Map(previous)
  next.delete(attachmentId)
  return next
}

export function useEventAttachments(
  eventIds: readonly string[],
): UseEventAttachmentsResult {
  /**
   * 用內容（而非陣列身分）當查詢鍵：
   * 呼叫端每次 render 給新陣列也不會重複查詢，同時 eventId 是 UUID（不含「|」）。
   */
  const idsKey = useMemo(() => [...new Set(eventIds)].sort().join('|'), [eventIds])

  const [state, setState] = useState<AttachmentsState>(INITIAL_STATE)
  const [reloadToken, setReloadToken] = useState(0)

  // 網址快取：attachmentId → { url, expiresAt }。用 ref 是為了避免過期判斷進 state。
  const urlCacheRef = useRef<Map<string, CachedUrl>>(new Map())
  const urlRequestsRef = useRef<Map<string, Promise<string>>>(new Map())

  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(EMPTY_URLS)
  const [urlErrors, setUrlErrors] = useState<ReadonlyMap<string, string>>(EMPTY_URLS)
  const [pendingUrlIds, setPendingUrlIds] = useState<ReadonlySet<string>>(EMPTY_IDS)

  const requestIdRef = useRef(0)
  const loadedIdsKeyRef = useRef<string | null>(null)

  useEffect(() => {
    const ids = idsKey.length === 0 ? [] : idsKey.split('|')

    requestIdRef.current += 1
    const requestId = requestIdRef.current
    const isReloadOfSameSet = loadedIdsKeyRef.current === idsKey
    loadedIdsKeyRef.current = idsKey

    if (ids.length === 0) {
      setState(INITIAL_STATE)
      return
    }

    setState((previous) => ({
      // 同一組 eventId 重新整理時保留舊資料，避免縮圖閃一下消失。
      status: isReloadOfSameSet && previous.status === 'ready' ? 'ready' : 'loading',
      byEvent: isReloadOfSameSet ? previous.byEvent : EMPTY_BY_EVENT,
      error: null,
      refreshing: isReloadOfSameSet && previous.status === 'ready',
    }))

    void attachmentRepo
      .listByEvents(ids)
      .then((list) => {
        // 換月或重複整理時，舊回應不可覆蓋新狀態。
        if (requestIdRef.current !== requestId) return
        setState({
          status: 'ready',
          byEvent: groupByEvent(list),
          error: null,
          refreshing: false,
        })
      })
      .catch((caught: unknown) => {
        if (requestIdRef.current !== requestId) return
        setState((previous) => ({
          status: previous.status === 'ready' ? 'ready' : 'error',
          byEvent: previous.byEvent,
          error: `讀取相片附件失敗：${attachmentErrorMessage(caught)}`,
          refreshing: false,
        }))
      })
  }, [idsKey, reloadToken])

  const reload = useCallback(() => {
    setReloadToken((value) => value + 1)
  }, [])

  const countByEvent = useCallback(
    (eventId: string): number => state.byEvent.get(eventId)?.length ?? 0,
    [state.byEvent],
  )

  const attachmentsFor = useCallback(
    (eventId: string): readonly Attachment[] => state.byEvent.get(eventId) ?? [],
    [state.byEvent],
  )

  const urlFor = useCallback(
    (attachmentId: string): string | null => urls.get(attachmentId) ?? null,
    [urls],
  )

  const isUrlLoading = useCallback(
    (attachmentId: string): boolean => pendingUrlIds.has(attachmentId),
    [pendingUrlIds],
  )

  const urlErrorFor = useCallback(
    (attachmentId: string): string | null => urlErrors.get(attachmentId) ?? null,
    [urlErrors],
  )

  const ensureUrl = useCallback(async (attachment: Attachment): Promise<string> => {
    const attachmentId = attachment.id

    const cached = urlCacheRef.current.get(attachmentId)
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      // 快取命中：把值補回 state（例如重新整理後元件重繪）。
      setUrls((previous) =>
        previous.get(attachmentId) === cached.url
          ? previous
          : new Map(previous).set(attachmentId, cached.url),
      )
      return cached.url
    }

    const inFlight = urlRequestsRef.current.get(attachmentId)
    if (inFlight !== undefined) return inFlight

    setPendingUrlIds((previous) => new Set(previous).add(attachmentId))

    const request = (async (): Promise<string> => {
      try {
        const url = await attachmentRepo.createDownloadUrl(attachment, DOWNLOAD_URL_TTL_SECONDS)

        if (typeof url !== 'string' || url.length === 0) {
          throw new AttachmentError('unknown', '伺服器沒有回傳相片網址，請稍後再試一次。')
        }

        urlCacheRef.current.set(attachmentId, {
          url,
          expiresAt: Date.now() + DOWNLOAD_URL_REUSE_MS,
        })
        setUrls((previous) => new Map(previous).set(attachmentId, url))
        setUrlErrors((previous) => withUrlRemoved(previous, attachmentId))

        return url
      } catch (caught) {
        const error = classifyAttachmentError(caught)
        setUrlErrors((previous) => new Map(previous).set(attachmentId, error.message))
        throw error
      } finally {
        urlRequestsRef.current.delete(attachmentId)
        setPendingUrlIds((previous) => {
          if (!previous.has(attachmentId)) return previous
          const next = new Set(previous)
          next.delete(attachmentId)
          return next
        })
      }
    })()

    urlRequestsRef.current.set(attachmentId, request)
    return request
  }, [])

  const upload = useCallback(
    async (eventId: string, image: CompressedImage): Promise<Attachment> => {
      const attachment = await attachmentRepo
        .upload({
          eventId,
          localUri: image.uri,
          mime: image.mime,
          bytes: image.bytes,
          width: image.width,
          height: image.height,
        })
        .catch((caught: unknown) => {
          throw classifyAttachmentError(caught)
        })

      setState((previous) => {
        const current = previous.byEvent.get(eventId) ?? []
        const next = new Map(previous.byEvent)
        next.set(
          eventId,
          [...current.filter((item) => item.id !== attachment.id), attachment],
        )
        return { ...previous, byEvent: next }
      })

      return attachment
    },
    [],
  )

  const remove = useCallback(async (attachment: Attachment): Promise<void> => {
    await attachmentRepo.remove(attachment.id).catch((caught: unknown) => {
      throw classifyAttachmentError(caught)
    })

    urlCacheRef.current.delete(attachment.id)
    urlRequestsRef.current.delete(attachment.id)

    setUrls((previous) => withUrlRemoved(previous, attachment.id))
    setUrlErrors((previous) => withUrlRemoved(previous, attachment.id))
    setPendingUrlIds((previous) => {
      if (!previous.has(attachment.id)) return previous
      const next = new Set(previous)
      next.delete(attachment.id)
      return next
    })

    setState((previous) => {
      const current = previous.byEvent.get(attachment.eventId) ?? []
      const remaining = current.filter((item) => item.id !== attachment.id)
      const next = new Map(previous.byEvent)

      if (remaining.length === 0) {
        next.delete(attachment.eventId)
      } else {
        next.set(attachment.eventId, remaining)
      }

      return { ...previous, byEvent: next }
    })
  }, [])

  return {
    status: state.status,
    refreshing: state.refreshing,
    error: state.error,
    attachmentsByEvent: state.byEvent,
    attachmentsFor,
    countByEvent,
    reload,
    urlFor,
    isUrlLoading,
    urlErrorFor,
    ensureUrl,
    upload,
    remove,
  }
}
