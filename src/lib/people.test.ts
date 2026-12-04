import { describe, expect, it } from 'vitest'

import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  personLabel,
  validateDisplayName,
} from './people'

describe('normalizeDisplayName', () => {
  it('去掉前後空白，保留中間空白與大小寫', () => {
    expect(normalizeDisplayName('  Michael  ')).toBe('Michael')
    expect(normalizeDisplayName('Vivian Lo')).toBe('Vivian Lo')
    expect(normalizeDisplayName('   ')).toBe('')
  })
})

describe('validateDisplayName', () => {
  it('合法名稱回傳整理後的值', () => {
    expect(validateDisplayName('  Michael  ')).toEqual({ ok: true, value: 'Michael' })
  })

  it('空白名稱被拒絕', () => {
    const result = validateDisplayName('   ')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe('名稱不可空白')
  })

  it('20 字可過、21 字不可過', () => {
    expect(validateDisplayName('字'.repeat(DISPLAY_NAME_MAX_LENGTH)).ok).toBe(true)

    const tooLong = validateDisplayName('字'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.error).toContain(String(DISPLAY_NAME_MAX_LENGTH))
  })
})

describe('personLabel', () => {
  it('有名字用名字，沒有就用 fallback', () => {
    expect(personLabel('Vivian', '對方')).toBe('Vivian')
    expect(personLabel(null, '對方')).toBe('對方')
    expect(personLabel(undefined, '我')).toBe('我')
    expect(personLabel('   ', '自己')).toBe('自己')
    expect(personLabel('  Michael  ', '我')).toBe('Michael')
  })
})
