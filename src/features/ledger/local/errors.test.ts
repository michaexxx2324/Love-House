import { describe, expect, it } from 'vitest'

import { ConflictError } from '../../../data/sync/version'
import { CONFLICT_MESSAGE, mutationErrorMessage } from './errors'

describe('mutationErrorMessage', () => {
  it('版本衝突翻成中文「這筆已被改過，請重新整理」，不顯示英文', () => {
    const message = mutationErrorMessage('儲存交易', new ConflictError('tx-1', 1, 2))

    expect(message).toBe('儲存交易失敗：這筆已被改過，請重新整理。')
    expect(message).toContain(CONFLICT_MESSAGE)
    expect(message).not.toContain('Version conflict')
  })

  it('一般錯誤保留動作與原因', () => {
    expect(mutationErrorMessage('刪除分類', new Error('找不到分類或無權限'))).toBe(
      '刪除分類失敗：找不到分類或無權限',
    )
  })

  it('非 Error 的例外也有中文說法', () => {
    expect(mutationErrorMessage('歸檔', 'network down')).toBe('歸檔失敗：network down')
    expect(mutationErrorMessage('歸檔', { code: 500 })).toBe('歸檔失敗：未知錯誤')
  })
})
