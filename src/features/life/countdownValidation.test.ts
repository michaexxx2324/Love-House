import { describe, expect, it } from 'vitest'

import { emptyCountdownDraft, validateCountdownDraft } from './countdownValidation'

describe('validateCountdownDraft', () => {
  it('合法輸入：去掉前後空白，空備註變 null', () => {
    const result = validateCountdownDraft({
      title: '  交往紀念日  ',
      notes: '   ',
      targetOn: '2020-05-20',
      repeatsYearly: true,
    })
    expect(result).toEqual({
      ok: true,
      value: {
        title: '交往紀念日',
        notes: null,
        targetOn: '2020-05-20',
        repeatsYearly: true,
      },
    })
  })

  it('名稱空白 → 錯誤；200 字可過、201 字不可過', () => {
    const empty = validateCountdownDraft({
      title: '   ',
      notes: '',
      targetOn: '2026-12-25',
      repeatsYearly: false,
    })
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.errors.title).toBe('請輸入倒數名稱')

    expect(
      validateCountdownDraft({
        title: '字'.repeat(200),
        notes: '',
        targetOn: '2026-12-25',
        repeatsYearly: false,
      }).ok,
    ).toBe(true)

    const tooLong = validateCountdownDraft({
      title: '字'.repeat(201),
      notes: '',
      targetOn: '2026-12-25',
      repeatsYearly: false,
    })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.errors.title).toContain('200')
  })

  it('備註超過 2000 字 → 錯誤', () => {
    const result = validateCountdownDraft({
      title: '旅行',
      notes: '字'.repeat(2001),
      targetOn: '2027-01-01',
      repeatsYearly: false,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.notes).toContain('2000')
  })

  it('目標日期必填、且必須是真實日期', () => {
    const missing = validateCountdownDraft(emptyCountdownDraft())
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.errors.targetOn).toBe('請選擇目標日期')

    for (const targetOn of ['2026-02-30', '2026-13-01', '2026-1-1', '']) {
      const result = validateCountdownDraft({
        title: 'x',
        notes: '',
        targetOn,
        repeatsYearly: false,
      })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors.targetOn).toBeDefined()
    }
  })

  it('多個欄位同時錯：一次回傳全部錯誤', () => {
    const result = validateCountdownDraft({
      title: '',
      notes: '字'.repeat(2001),
      targetOn: 'bad',
      repeatsYearly: false,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(['notes', 'targetOn', 'title'])
    }
  })
})

describe('emptyCountdownDraft', () => {
  it('空白、未選日期、預設不每年重複', () => {
    expect(emptyCountdownDraft()).toEqual({
      title: '',
      notes: '',
      targetOn: null,
      repeatsYearly: false,
    })
  })
})
