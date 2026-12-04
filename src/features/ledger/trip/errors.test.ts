import { describe, expect, it } from 'vitest'

import { ConflictError } from '../../../data/sync/version'
import { errorMessage, mutationErrorMessage } from './errors'

describe('errorMessage', () => {
  it('Error 取 message，字串原樣，其餘給未知錯誤', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('壞了')).toBe('壞了')
    expect(errorMessage(42)).toBe('未知錯誤')
  })
})

describe('mutationErrorMessage', () => {
  it('版本衝突翻成繁中，並要求重新整理後再操作', () => {
    const message = mutationErrorMessage('儲存支出', new ConflictError('tx-1', 1, 2))

    expect(message).toContain('儲存支出失敗')
    expect(message).toContain('這筆已被改過')
    expect(message).toContain('重新整理')
  })

  it('一般錯誤保留原始訊息，方便真機對照 log', () => {
    expect(mutationErrorMessage('刪除支出', new Error('network down'))).toBe(
      '刪除支出失敗：network down',
    )
  })
})
