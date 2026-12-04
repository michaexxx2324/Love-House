import { describe, expect, it } from 'vitest'
import type { Transaction, Wallet } from '../../data/repos/types'
import { reconciliationDeltaMinor, totalBalanceMinor, walletBalanceMinor } from './balance'

function wallet(overrides: Partial<Wallet> = {}): Wallet {
  return {
    id: 'wallet',
    coupleId: 'couple',
    ledgerId: 'ledger',
    ownerUserId: 'user-me',
    name: '現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'HKD',
    archived: false,
    version: 1,
    ...overrides,
  }
}

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx',
    coupleId: 'couple',
    ledgerId: 'ledger',
    walletId: 'wallet',
    categoryId: null,
    kind: 'expense',
    amountMinor: 0,
    currency: 'HKD',
    fxRate: 1,
    baseAmountMinor: 0,
    occurredOn: '2026-12-03',
    note: null,
    payerUserId: 'user-me',
    attribution: 'self',
    splitRatio: 0.5,
    visibilityScope: 'personal',
    ocrStatus: 'confirmed',
    transferGroupId: null,
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
    version: 1,
    deletedAt: null,
    ...overrides,
  }
}

describe('walletBalanceMinor', () => {
  it('期初 + 收入 − 支出', () => {
    const balance = walletBalanceMinor(wallet({ openingBalanceMinor: 10000 }), [
      tx({ kind: 'income', baseAmountMinor: 5000 }),
      tx({ kind: 'expense', baseAmountMinor: 3000 }),
    ])
    expect(balance).toBe(12000)
  })

  it('轉帳用帶正負號的金額直接加', () => {
    const balance = walletBalanceMinor(wallet({ openingBalanceMinor: 10000 }), [
      tx({ kind: 'transfer', amountMinor: -4000, baseAmountMinor: 4000 }),
      tx({ kind: 'transfer', amountMinor: 4000, baseAmountMinor: 4000 }),
    ])
    expect(balance).toBe(10000)
  })

  it('只計算屬於這個錢包的交易', () => {
    const balance = walletBalanceMinor(wallet({ openingBalanceMinor: 1000 }), [
      tx({ kind: 'expense', baseAmountMinor: 500, walletId: 'other' }),
      tx({ kind: 'expense', baseAmountMinor: 200, walletId: 'wallet' }),
    ])
    expect(balance).toBe(800)
  })

  it('軟刪除與未確認 OCR 不影響餘額', () => {
    const balance = walletBalanceMinor(wallet({ openingBalanceMinor: 1000 }), [
      tx({ kind: 'expense', baseAmountMinor: 500, deletedAt: '2026-12-04T00:00:00Z' }),
      tx({ kind: 'expense', baseAmountMinor: 300, ocrStatus: 'recognized' }),
      tx({ kind: 'expense', baseAmountMinor: 100 }),
    ])
    expect(balance).toBe(900)
  })

  it('可以變成負數（信用卡／欠債）', () => {
    const balance = walletBalanceMinor(wallet({ openingBalanceMinor: 0 }), [
      tx({ kind: 'expense', baseAmountMinor: 5000 }),
    ])
    expect(balance).toBe(-5000)
  })
})

describe('totalBalanceMinor', () => {
  it('多個錢包合計', () => {
    const total = totalBalanceMinor(
      [
        wallet({ id: 'a', openingBalanceMinor: 1000 }),
        wallet({ id: 'b', openingBalanceMinor: 2000 }),
      ],
      [tx({ walletId: 'a', kind: 'expense', baseAmountMinor: 500 })],
    )
    expect(total).toBe(2500)
  })

  it('沒有錢包時為 0', () => {
    expect(totalBalanceMinor([], [])).toBe(0)
  })
})

describe('reconciliationDeltaMinor', () => {
  it('實際比計算多 → 正差額', () => {
    expect(reconciliationDeltaMinor(1200, 1000)).toBe(200)
  })

  it('實際比計算少 → 負差額', () => {
    expect(reconciliationDeltaMinor(800, 1000)).toBe(-200)
  })
})
