import { describe, expect, it } from 'vitest'

import {
  AttachmentError,
  attachmentErrorMessage,
  classifyAttachmentError,
  permissionDeniedMessage,
} from './errors'
import { formatFileSize, formatPhotoCount, formatPhotoCountLabel } from './format'

/**
 * 附件錯誤分類的單元測試（PROJECT.md D11：純邏輯要能測）。
 *
 * 這裡只測不碰 React Native／Expo 原生模組的部分：
 * 「權限被拒」「檔案太大」「網路失敗」要能被分辨，
 * 因為介面會依這三類給不同的下一步指示（§6.12 附件方案 B）。
 */

describe('classifyAttachmentError', () => {
  it('原樣保留已分類的 AttachmentError', () => {
    const original = new AttachmentError('too-large', '相片太大')
    expect(classifyAttachmentError(original)).toBe(original)
  })

  it('HTTP 413 → 檔案太大', () => {
    const caught = Object.assign(new Error('upload failed'), { statusCode: 413 })
    expect(classifyAttachmentError(caught).kind).toBe('too-large')
  })

  it('401 → 權限問題', () => {
    const caught = Object.assign(new Error('unauthorized'), { status: 401 })
    expect(classifyAttachmentError(caught).kind).toBe('permission')
  })

  it('RLS 拒絕 → 權限問題', () => {
    const caught = new Error('new row violates row-level security policy for table "attachments"')
    expect(classifyAttachmentError(caught).kind).toBe('permission')
  })

  it('網絡錯誤訊息 → 網路失敗', () => {
    const caught = new TypeError('Network request failed')
    expect(classifyAttachmentError(caught).kind).toBe('network')
  })

  it('認不出的錯誤保留原始訊息，不假裝知道原因', () => {
    const result = classifyAttachmentError(new Error('boom'))
    expect(result.kind).toBe('unknown')
    expect(result.message).toContain('boom')
  })

  it('attachmentErrorMessage 可直接顯示中文', () => {
    expect(attachmentErrorMessage(new TypeError('fetch failed'))).toContain('網絡')
  })
})

describe('permissionDeniedMessage', () => {
  it('還能再次詢問時請使用者按允許', () => {
    expect(permissionDeniedMessage(true)).toContain('允許')
  })

  it('已被永久拒絕時指向系統設定', () => {
    expect(permissionDeniedMessage(false)).toContain('系統設定')
  })
})

describe('format', () => {
  it('相片數量標記', () => {
    expect(formatPhotoCount(2)).toBe('📷 2')
    expect(formatPhotoCountLabel(0)).toBe('沒有相片')
    expect(formatPhotoCountLabel(3)).toBe('3 張相片')
  })

  it('檔案大小', () => {
    expect(formatFileSize(0)).toBe('0 KB')
    expect(formatFileSize(300 * 1024)).toBe('300 KB')
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB')
  })
})
