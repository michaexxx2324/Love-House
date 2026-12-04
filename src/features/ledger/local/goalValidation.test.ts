import { describe, expect, it } from 'vitest'

import type { Wallet } from '../../../data/repos/types'
import { validateGoalDepositDraft } from './goalValidation'
import type { GoalDepositFormDraft } from './goalValidation'

const WALLET: Wallet = {
  id: 'w-cash',
  coupleId: 'couple',
  ledgerId: 'ledger',
  ownerUserId: 'me',
  name: '現金',
  type: 'cash',
  openingBalanceMinor: 0,
  currency: 'HKD',
  archived: false,
  version: 1,
}

const WALLETS: readonly Wallet[] = [WALLET]

function draft(overrides: Partial<GoalDepositFormDraft>): GoalDepositFormDraft {
  return {
    amount: '500',
    walletId: WALLET.id,
    occurredOn: '2026-12-03',
    note: '',
    ...overrides,
  }
}

describe('validateGoalDepositDraft', () => {
  it('正數＝存入：轉成最小單位並把空白備註變成 null', () => {
    const result = validateGoalDepositDraft(draft({ amount: '500.50' }), 'HKD', 0, WALLETS)
    expect(result).toEqual({
      ok: true,
      input: {
        amountMinor: 50050,
        walletId: 'w-cash',
        occurredOn: '2026-12-03',
        note: null,
      },
    })
  })

  it('負數＝提出：不超過已存金額就放行', () => {
    const result = validateGoalDepositDraft(draft({ amount: '-200' }), 'HKD', 50000, WALLETS)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.input.amountMinor).toBe(-20000)
  })

  it('提出金額等於已存金額可以（提出後歸零）', () => {
    const result = validateGoalDepositDraft(draft({ amount: '-500' }), 'HKD', 50000, WALLETS)
    expect(result.ok).toBe(true)
  })

  it('提出金額超過已存金額：中文說明並指名目前金額', () => {
    const result = validateGoalDepositDraft(draft({ amount: '-600' }), 'HKD', 50000, WALLETS)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.amount).toContain('不能超過已存金額')
      expect(result.errors.amount).toContain('HKD 500.00')
    }
  })

  it('空白金額擋掉', () => {
    const result = validateGoalDepositDraft(draft({ amount: '   ' }), 'HKD', 0, WALLETS)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.amount).toContain('請輸入金額')
  })

  it('0 擋掉', () => {
    const result = validateGoalDepositDraft(draft({ amount: '0' }), 'HKD', 0, WALLETS)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.amount).toContain('不能是 0')
  })

  it('金額格式不對（HKD 超過 2 位小數）擋掉', () => {
    const result = validateGoalDepositDraft(draft({ amount: '12.345' }), 'HKD', 0, WALLETS)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.amount).toContain('最多 2 位小數')
  })

  it('JPY 不接受小數', () => {
    const result = validateGoalDepositDraft(draft({ amount: '500.5' }), 'JPY', 0, WALLETS)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.amount).toContain('整數')
  })

  it('沒選錢包（或選到不在可選清單的錢包）擋掉', () => {
    const missing = validateGoalDepositDraft(draft({ walletId: '' }), 'HKD', 0, WALLETS)
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.errors.walletId).toBeDefined()

    const notSelectable = validateGoalDepositDraft(
      draft({ walletId: 'w-old' }),
      'HKD',
      0,
      WALLETS,
    )
    expect(notSelectable.ok).toBe(false)
  })

  it('日期格式錯誤擋掉', () => {
    const result = validateGoalDepositDraft(
      draft({ occurredOn: '2026-02-31' }),
      'HKD',
      0,
      WALLETS,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.occurredOn).toBeDefined()
  })

  it('備註保留原文（只去頭尾空白）', () => {
    const result = validateGoalDepositDraft(
      draft({ note: '  生活費剩的  ' }),
      'HKD',
      0,
      WALLETS,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.input.note).toBe('生活費剩的')
  })
})
