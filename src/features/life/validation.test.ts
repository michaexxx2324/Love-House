import { describe, expect, it } from 'vitest'

import { emptyTodoDraft, validateTodoDraft } from './validation'

const MEMBERS = ['me', 'partner'] as const

describe('validateTodoDraft', () => {
  it('合法輸入：去掉前後空白，備註空白變成 null', () => {
    const result = validateTodoDraft(
      { title: '  買牛奶  ', notes: '   ', assigneeUserId: 'partner', dueOn: '2026-12-05' },
      { memberIds: MEMBERS },
    )
    expect(result).toEqual({
      ok: true,
      value: {
        title: '買牛奶',
        notes: null,
        assigneeUserId: 'partner',
        dueOn: '2026-12-05',
      },
    })
  })

  it('標題空白或只有空白字元 → 錯誤', () => {
    const result = validateTodoDraft(emptyTodoDraft(), { memberIds: MEMBERS })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.title).toBe('請輸入待辦內容')
  })

  it('標題 200 字可過、201 字不可過', () => {
    const okLength = '字'.repeat(200)
    expect(
      validateTodoDraft({ title: okLength, notes: '', assigneeUserId: null, dueOn: null }).ok,
    ).toBe(true)

    const tooLong = validateTodoDraft({
      title: '字'.repeat(201),
      notes: '',
      assigneeUserId: null,
      dueOn: null,
    })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.errors.title).toContain('200')
  })

  it('備註超過 2000 字 → 錯誤；剛好 2000 字可過', () => {
    expect(
      validateTodoDraft({
        title: 'x',
        notes: '字'.repeat(2000),
        assigneeUserId: null,
        dueOn: null,
      }).ok,
    ).toBe(true)

    const tooLong = validateTodoDraft({
      title: 'x',
      notes: '字'.repeat(2001),
      assigneeUserId: null,
      dueOn: null,
    })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.errors.notes).toContain('2000')
  })

  it('到期日可為 null；格式錯或不存在 → 錯誤', () => {
    expect(
      validateTodoDraft({ title: 'x', notes: '', assigneeUserId: null, dueOn: null }).ok,
    ).toBe(true)

    for (const dueOn of ['2026-02-30', '2026-13-01', '12/05', '']) {
      const result = validateTodoDraft({ title: 'x', notes: '', assigneeUserId: null, dueOn })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors.dueOn).toBeDefined()
    }
  })

  it('指派對象必須是目前的成員；null（不指定）永遠可過', () => {
    const stranger = validateTodoDraft(
      { title: 'x', notes: '', assigneeUserId: 'stranger', dueOn: null },
      { memberIds: MEMBERS },
    )
    expect(stranger.ok).toBe(false)
    if (!stranger.ok) expect(stranger.errors.assigneeUserId).toBe('只能指派給自己或對方')

    expect(
      validateTodoDraft(
        { title: 'x', notes: '', assigneeUserId: null, dueOn: null },
        { memberIds: MEMBERS },
      ).ok,
    ).toBe(true)
  })

  it('沒有提供成員清單時只檢查格式（實際仍由 RLS 擋）', () => {
    expect(
      validateTodoDraft({ title: 'x', notes: '', assigneeUserId: 'anyone', dueOn: null }).ok,
    ).toBe(true)
  })

  it('多個欄位同時錯：一次回傳全部錯誤', () => {
    const result = validateTodoDraft(
      { title: '', notes: '字'.repeat(2001), assigneeUserId: 'stranger', dueOn: 'bad' },
      { memberIds: MEMBERS },
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual([
        'assigneeUserId',
        'dueOn',
        'notes',
        'title',
      ])
    }
  })
})

describe('emptyTodoDraft', () => {
  it('預設空白、可指定預設負責人', () => {
    expect(emptyTodoDraft()).toEqual({
      title: '',
      notes: '',
      assigneeUserId: null,
      dueOn: null,
    })
    expect(emptyTodoDraft('me').assigneeUserId).toBe('me')
  })
})
