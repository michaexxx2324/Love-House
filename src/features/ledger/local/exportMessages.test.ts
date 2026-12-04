import { describe, expect, it } from 'vitest'

import {
  EMPTY_RANGE_MESSAGE,
  SHARING_UNAVAILABLE_MESSAGE,
  detailOf,
  exportFailureMessage,
} from './exportMessages'

describe('detailOf', () => {
  it('Error 取 message；字串照收；其餘給「未知錯誤」', () => {
    expect(detailOf(new Error('boom'))).toBe('boom')
    expect(detailOf('network down')).toBe('network down')
    expect(detailOf(42)).toBe('未知錯誤')
    expect(detailOf(null)).toBe('未知錯誤')
    expect(detailOf(undefined)).toBe('未知錯誤')
  })

  it('空訊息不顯示空白，退回錯誤名稱或「未知錯誤」', () => {
    expect(detailOf(new Error(''))).toBe('Error')
    expect(detailOf('   ')).toBe('未知錯誤')
  })
})

describe('exportFailureMessage', () => {
  it('查詢失敗：說明是查詢，並提示重試', () => {
    const message = exportFailureMessage('query', new Error('timeout'))
    expect(message).toContain('查詢交易失敗')
    expect(message).toContain('timeout')
    expect(message).toContain('重試')
  })

  it('寫檔失敗：說明是寫檔，並提示儲存空間', () => {
    const message = exportFailureMessage('write', new Error('ENOSPC'))
    expect(message).toContain('寫入 CSV 檔失敗')
    expect(message).toContain('ENOSPC')
    expect(message).toContain('儲存空間')
  })

  it('分享失敗：說明是分享，且告知檔案已寫好可以再匯出', () => {
    const message = exportFailureMessage('share', new Error('no activity'))
    expect(message).toContain('開啟分享失敗')
    expect(message).toContain('no activity')
    expect(message).toContain('再按一次')
  })

  it('非 Error 的值也要能產生中文訊息（不吞錯）', () => {
    expect(exportFailureMessage('query', 'offline')).toContain('offline')
    expect(exportFailureMessage('write', undefined)).toContain('未知錯誤')
  })
})

describe('固定文案', () => {
  it('分享不可用與空範圍都有中文說明（不靜默失敗）', () => {
    expect(SHARING_UNAVAILABLE_MESSAGE).toContain('不支援系統分享')
    expect(SHARING_UNAVAILABLE_MESSAGE).toContain('iOS')
    expect(EMPTY_RANGE_MESSAGE).toContain('沒有可匯出的交易')
  })
})
