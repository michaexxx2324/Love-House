import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'

import type { Attachment } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import type { StagedPhoto } from './types'

/**
 * 事件附件的縮圖列與大圖檢視（PROJECT.md §6.12 方案 B）。
 *
 * 這裡是「按需下載」的邊界：只有這個元件被掛載（使用者打開事件表單）
 * 才會呼叫 ensureUrl 換簽名網址；月視圖只顯示 📷 數量，不載入任何圖片。
 *
 * 兩種縮圖列共用同一組樣式：
 * - AttachmentStrip：已上傳的附件（點縮圖 → 大圖，可移除）
 * - StagedPhotoStrip：表單內尚未上傳的本機相片（顯示原圖縮圖，可移除）
 */

const THUMB_SIZE = 88

export interface AttachmentStripProps {
  readonly attachments: readonly Attachment[]
  readonly loading: boolean
  readonly error: string | null
  readonly urlFor: (attachmentId: string) => string | null
  readonly isUrlLoading: (attachmentId: string) => boolean
  readonly urlErrorFor: (attachmentId: string) => string | null
  readonly ensureUrl: (attachment: Attachment) => Promise<string>
  readonly onRetryLoad: () => void
  readonly onRemove?: (attachment: Attachment) => void
  readonly removingId?: string | null
  readonly disabled?: boolean
}

export function AttachmentStrip({
  attachments,
  loading,
  error,
  urlFor,
  isUrlLoading,
  urlErrorFor,
  ensureUrl,
  onRetryLoad,
  onRemove,
  removingId = null,
  disabled = false,
}: AttachmentStripProps) {
  const [viewerUrl, setViewerUrl] = useState<string | null>(null)

  if (loading) {
    return (
      <View style={styles.stateRow}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.stateText}>讀取相片…</Text>
      </View>
    )
  }

  if (error !== null) {
    return (
      <View style={styles.stateBlock}>
        <Text style={styles.errorText}>{error}</Text>
        <Button
          label="重新讀取"
          variant="ghost"
          onPress={onRetryLoad}
          style={styles.retryButton}
        />
      </View>
    )
  }

  if (attachments.length === 0) {
    return <Text style={styles.emptyText}>還沒有相片。</Text>
  }

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.stripContent}
      >
        {attachments.map((attachment) => (
          <AttachmentThumb
            key={attachment.id}
            attachment={attachment}
            url={urlFor(attachment.id)}
            loading={isUrlLoading(attachment.id)}
            error={urlErrorFor(attachment.id)}
            ensureUrl={ensureUrl}
            onOpen={setViewerUrl}
            onRemove={onRemove}
            removing={removingId === attachment.id}
            disabled={disabled}
          />
        ))}
      </ScrollView>

      <PhotoViewer url={viewerUrl} onClose={() => setViewerUrl(null)} />
    </>
  )
}

interface AttachmentThumbProps {
  readonly attachment: Attachment
  readonly url: string | null
  readonly loading: boolean
  readonly error: string | null
  readonly ensureUrl: (attachment: Attachment) => Promise<string>
  readonly onOpen: (url: string) => void
  readonly onRemove?: (attachment: Attachment) => void
  readonly removing: boolean
  readonly disabled: boolean
}

function AttachmentThumb({
  attachment,
  url,
  loading,
  error,
  ensureUrl,
  onOpen,
  onRemove,
  removing,
  disabled,
}: AttachmentThumbProps) {
  // 每個縮圖自己決定「什麼時候第一次要網址」＝它出現在畫面上時。
  const requestedRef = useRef(false)

  useEffect(() => {
    if (requestedRef.current || url !== null) return
    requestedRef.current = true
    // 失敗原因由 hook 的 urlErrorFor 顯示；這裡只避免 unhandled rejection。
    void ensureUrl(attachment).catch(() => undefined)
  }, [attachment, ensureUrl, url])

  function handlePress() {
    if (url !== null) {
      onOpen(url)
      return
    }
    if (error !== null) {
      requestedRef.current = true
      void ensureUrl(attachment).catch(() => undefined)
    }
  }

  const isInteractive = url !== null || error !== null

  return (
    <View style={styles.thumbWrapper}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          url !== null
            ? '查看相片大圖'
            : error !== null
              ? '重新載入相片'
              : '相片載入中'
        }
        accessibilityState={{ disabled: !isInteractive || disabled || removing }}
        disabled={!isInteractive || disabled || removing}
        onPress={handlePress}
        style={({ pressed }) => [styles.thumb, pressed ? styles.thumbPressed : null]}
      >
        {url !== null ? (
          <Image source={{ uri: url }} style={styles.thumbImage} resizeMode="cover" />
        ) : loading ? (
          <View style={styles.thumbState}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : error !== null ? (
          <View style={styles.thumbState}>
            <Text style={styles.thumbErrorText}>載入失敗</Text>
            <Text style={styles.thumbErrorHint}>點一下重試</Text>
          </View>
        ) : (
          <View style={styles.thumbState}>
            <ActivityIndicator color={colors.primary} />
          </View>
        )}
      </Pressable>

      {onRemove !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="移除相片"
          hitSlop={hitSlop}
          disabled={disabled || removing}
          onPress={() => onRemove(attachment)}
          style={styles.removeButton}
        >
          {removing ? (
            <ActivityIndicator color={colors.textInverse} size="small" />
          ) : (
            <Text style={styles.removeLabel}>×</Text>
          )}
        </Pressable>
      ) : null}
    </View>
  )
}

interface PhotoViewerProps {
  readonly url: string | null
  readonly onClose: () => void
}

function PhotoViewer({ url, onClose }: PhotoViewerProps) {
  return (
    <Modal visible={url !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewerBackdrop}>
        <Text style={styles.viewerTitle}>相片</Text>
        {url !== null ? (
          <Image source={{ uri: url }} style={styles.viewerImage} resizeMode="contain" />
        ) : null}
        <Button label="關閉" variant="secondary" onPress={onClose} style={styles.viewerClose} />
      </View>
    </Modal>
  )
}

export interface StagedPhotoStripProps {
  readonly photos: readonly StagedPhoto[]
  readonly onRemove: (photoId: string) => void
  readonly disabled?: boolean
}

/** 表單內尚未上傳的相片；按下「儲存」才會壓縮並上傳。 */
export function StagedPhotoStrip({
  photos,
  onRemove,
  disabled = false,
}: StagedPhotoStripProps) {
  if (photos.length === 0) return null

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.stripContent}
    >
      {photos.map((photo) => (
        <View key={photo.id} style={styles.thumbWrapper}>
          <View style={styles.thumb}>
            <Image source={{ uri: photo.uri }} style={styles.thumbImage} resizeMode="cover" />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="移除這張相片"
            hitSlop={hitSlop}
            disabled={disabled}
            onPress={() => onRemove(photo.id)}
            style={styles.removeButton}
          >
            <Text style={styles.removeLabel}>×</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  stripContent: { gap: spacing.md, paddingVertical: spacing.xs },
  thumbWrapper: { width: THUMB_SIZE, height: THUMB_SIZE },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbPressed: { opacity: 0.8 },
  thumbImage: { width: '100%', height: '100%' },
  thumbState: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  thumbErrorText: { ...text.caption, color: colors.danger, fontWeight: '600' },
  thumbErrorHint: { ...text.caption },
  removeButton: {
    position: 'absolute',
    top: -spacing.xs,
    right: -spacing.xs,
    width: 24,
    height: 24,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.danger,
  },
  removeLabel: { ...text.body, color: colors.textInverse, fontWeight: '700', lineHeight: 20 },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  stateText: { ...text.caption },
  stateBlock: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...text.caption, color: colors.danger },
  retryButton: { alignSelf: 'flex-start', minHeight: 36, paddingHorizontal: 0 },
  emptyText: { ...text.caption },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    padding: spacing.lg,
    justifyContent: 'space-between',
  },
  viewerTitle: { ...text.title, color: colors.textInverse },
  viewerImage: { flex: 1, width: '100%', marginVertical: spacing.md },
  viewerClose: { marginTop: spacing.md },
})
