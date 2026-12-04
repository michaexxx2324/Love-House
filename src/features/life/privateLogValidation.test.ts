import { describe, expect, it } from 'vitest'

import {
  emptyIntimacyDraft,
  emptyPeriodDraft,
  INTIMACY_MOODS,
  validateIntimacyDraft,
  validatePeriodDraft,
} from './privateLogValidation'

const TODAY = '2026-12-04'

describe('validatePeriodDraft', () => {
  it('合法：今天、備註去掉空白後變 null', () => {
    expect(validatePeriodDraft({ startedOn: TODAY, note: '  第一天  ' }, TODAY)).toEqual({
      ok: true,
      value: { startedOn: TODAY, note: '第一天' },
    })
  })

  it('日期必填、不可未來、必須真實存在', () => {
    const missing = validatePeriodDraft({ startedOn: null, note: '' }, TODAY)
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.errors.startedOn).toBe('請選擇開始日')

    const future = validatePeriodDraft({ startedOn: '2026-12-05', note: '' }, TODAY)
    expect(future.ok).toBe(false)
    if (!future.ok) expect(future.errors.startedOn).toBe('開始日不可晚於今天')

    for (const startedOn of ['2026-02-30', '2026-13-01', '']) {
      const result = validatePeriodDraft({ startedOn, note: '' }, TODAY)
      expect(result.ok).toBe(false)
    }
  })

  it('備註超過 2000 字 → 錯誤', () => {
    const result = validatePeriodDraft(
      { startedOn: TODAY, note: '字'.repeat(2001) },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.note).toContain('2000')
  })
})

describe('validateIntimacyDraft', () => {
  it('合法：日期＋固定心情＋備註', () => {
    expect(
      validateIntimacyDraft(
        { occurredOn: TODAY, mood: '甜蜜', note: '  很好  ' },
        TODAY,
      ),
    ).toEqual({
      ok: true,
      value: { occurredOn: TODAY, mood: '甜蜜', note: '很好' },
    })
  })

  it('心情可以不填（null）', () => {
    expect(
      validateIntimacyDraft({ occurredOn: TODAY, mood: null, note: '' }, TODAY),
    ).toEqual({
      ok: true,
      value: { occurredOn: TODAY, mood: null, note: null },
    })
  })

  it('心情只接受固定選項', () => {
    const result = validateIntimacyDraft(
      { occurredOn: TODAY, mood: '自創心情', note: '' },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.mood).toBe('心情選項不正確')

    for (const mood of INTIMACY_MOODS) {
      expect(
        validateIntimacyDraft({ occurredOn: TODAY, mood, note: '' }, TODAY).ok,
      ).toBe(true)
    }
  })

  it('日期必填、不可未來；備註上限 2000 字', () => {
    const missing = validateIntimacyDraft(
      { occurredOn: null, mood: null, note: '' },
      TODAY,
    )
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.errors.occurredOn).toBe('請選擇日期')

    const future = validateIntimacyDraft(
      { occurredOn: '2026-12-05', mood: null, note: '' },
      TODAY,
    )
    expect(future.ok).toBe(false)
    if (!future.ok) expect(future.errors.occurredOn).toBe('日期不可晚於今天')

    const longNote = validateIntimacyDraft(
      { occurredOn: TODAY, mood: null, note: '字'.repeat(2001) },
      TODAY,
    )
    expect(longNote.ok).toBe(false)
    if (!longNote.ok) expect(longNote.errors.note).toContain('2000')
  })
})

describe('預設草稿', () => {
  it('經期與親密都預設今天、心情不填', () => {
    expect(emptyPeriodDraft(TODAY)).toEqual({ startedOn: TODAY, note: '' })
    expect(emptyIntimacyDraft(TODAY)).toEqual({
      occurredOn: TODAY,
      mood: null,
      note: '',
    })
  })
})
