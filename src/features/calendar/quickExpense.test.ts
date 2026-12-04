import { describe, expect, it } from 'vitest'

import type { Wallet } from '../../data/repos/types'
import { QUICK_EXPENSE_NOTE_MAX_LENGTH, validateQuickExpense } from './quickExpense'

const WALLETS: readonly Wallet[] = [
  {
    id: 'wallet-hkd',
    coupleId: 'couple-1',
    ledgerId: 'ledger-viewer',
    ownerUserId: 'viewer-user',
    name: '現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'HKD',
    archived: false,
    version: 1,
  },
  {
    id: 'wallet-jpy',
    coupleId: 'couple-1',
    ledgerId: 'ledger-viewer',
    ownerUserId: 'viewer-user',
    name: '日圓現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'JPY',
    archived: false,
    version: 1,
  },
]

function validate(overrides: Partial<Parameters<typeof validateQuickExpense>[0]> = {}) {
  return validateQuickExpense(
    { amount: '128.50', walletId: 'wallet-hkd', categoryId: null, note: '', ...overrides },
    WALLETS,
  )
}

describe('validateQuickExpense', () => {
  it('合法輸入回最小單位金額，空白備註轉 null', () => {
    expect(validate()).toEqual({ ok: true, amountMinor: 12850, note: null })
  })

  it('備註去頭尾空白後保留', () => {
    expect(validate({ note: '  市場晚餐  ' })).toEqual({
      ok: true,
      amountMinor: 12850,
      note: '市場晚餐',
    })
  })

  it('金額必填且必須大於 0', () => {
    const empty = validate({ amount: '   ' })
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.errors.amount).toBe('請輸入金額')

    const zero = validate({ amount: '0' })
    expect(zero.ok).toBe(false)
    if (!zero.ok) expect(zero.errors.amount).toBe('金額必須大於 0')

    const negative = validate({ amount: '-5' })
    expect(negative.ok).toBe(false)
    if (!negative.ok) expect(negative.errors.amount).toBe('金額必須大於 0')
  })

  it('超過錢包幣別的小數位視為無效（不默默四捨五入）', () => {
    const hkd = validate({ amount: '12.345' })
    expect(hkd.ok).toBe(false)
    if (!hkd.ok) expect(hkd.errors.amount).toBe('請輸入有效的金額')

    // JPY 0 位小數
    const jpy = validate({ amount: '100.5', walletId: 'wallet-jpy' })
    expect(jpy.ok).toBe(false)
    if (!jpy.ok) expect(jpy.errors.amount).toBe('請輸入有效的金額')
  })

  it('JPY 用 0 位小數解析', () => {
    expect(validate({ amount: '1500', walletId: 'wallet-jpy' })).toEqual({
      ok: true,
      amountMinor: 1500,
      note: null,
    })
  })

  it('沒有選錢包或錢包不存在都要擋', () => {
    const missing = validate({ walletId: '' })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.errors.walletId).toBe('請選擇錢包')

    const unknown = validate({ walletId: 'wallet-unknown' })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.errors.walletId).toBe('請選擇錢包')
  })

  it('備註超過上限要擋', () => {
    const tooLong = validate({ note: 'x'.repeat(QUICK_EXPENSE_NOTE_MAX_LENGTH + 1) })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) {
      expect(tooLong.errors.note).toBe(`備註最多 ${QUICK_EXPENSE_NOTE_MAX_LENGTH} 字`)
    }
  })
})
