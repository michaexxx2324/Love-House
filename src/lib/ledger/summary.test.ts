import { describe, expect, it } from 'vitest'
import type { Transaction } from '../../data/repos/types'
import { countsInReports, summariseMonth, viewerShareMinor } from './summary'

const ME = 'user-me'
const HER = 'user-her'

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx',
    coupleId: 'couple',
    ledgerId: 'ledger',
    walletId: 'wallet',
    categoryId: null,
    kind: 'expense',
    amountMinor: 1000,
    currency: 'HKD',
    fxRate: 1,
    baseAmountMinor: 1000,
    occurredOn: '2026-12-03',
    note: null,
    payerUserId: ME,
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

describe('countsInReports', () => {
  it('一般交易計入', () => {
    expect(countsInReports(tx({}))).toBe(true)
  })

  it('轉帳不計入收支', () => {
    expect(countsInReports(tx({ kind: 'transfer' }))).toBe(false)
  })

  it('軟刪除不計入', () => {
    expect(countsInReports(tx({ deletedAt: '2026-12-04T00:00:00Z' }))).toBe(false)
  })

  it('OCR 未確認不計入', () => {
    expect(countsInReports(tx({ ocrStatus: 'recognized' }))).toBe(false)
    expect(countsInReports(tx({ ocrStatus: 'none' }))).toBe(true)
  })
})

describe('viewerShareMinor', () => {
  it('私人交易只算付款人', () => {
    expect(viewerShareMinor(tx({}), ME)).toBe(1000)
    expect(viewerShareMinor(tx({}), HER)).toBe(0)
  })

  it('共同 50/50 各半', () => {
    const shared = tx({ attribution: 'shared', baseAmountMinor: 200 })
    expect(viewerShareMinor(shared, ME)).toBe(100)
    expect(viewerShareMinor(shared, HER)).toBe(100)
  })

  it('共同交易尾數歸付款人', () => {
    const shared = tx({ attribution: 'shared', baseAmountMinor: 201 })
    expect(viewerShareMinor(shared, ME)).toBe(101)
    expect(viewerShareMinor(shared, HER)).toBe(100)
  })
})

describe('summariseMonth', () => {
  it('支出與收入分開加總，淨額正確', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [
        tx({ id: 'a', kind: 'expense', baseAmountMinor: 500 }),
        tx({ id: 'b', kind: 'income', baseAmountMinor: 2000 }),
      ],
    })

    expect(summary.expenseMinor).toBe(500)
    expect(summary.incomeMinor).toBe(2000)
    expect(summary.netMinor).toBe(1500)
    expect(summary.transactionCount).toBe(2)
  })

  it('轉帳只記錄金額，不進收支', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [
        tx({ id: 'a', kind: 'transfer', amountMinor: -3000, baseAmountMinor: 3000 }),
        tx({ id: 'b', kind: 'expense', baseAmountMinor: 500 }),
      ],
    })

    expect(summary.expenseMinor).toBe(500)
    expect(summary.incomeMinor).toBe(0)
    expect(summary.transferMinor).toBe(3000)
    expect(summary.transactionCount).toBe(1)
  })

  it('共同支出依分攤計入我的月結', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [tx({ attribution: 'shared', baseAmountMinor: 400 })],
    })

    expect(summary.expenseMinor).toBe(200)
    expect(summary.sharedPaidByMeMinor).toBe(200)
    expect(summary.sharedPaidByOtherMinor).toBe(0)
  })

  it('對方付的共同支出，我只算自己的份', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [
        tx({ attribution: 'shared', baseAmountMinor: 400, payerUserId: HER, walletId: 'her-wallet' }),
      ],
    })

    expect(summary.expenseMinor).toBe(200)
    expect(summary.sharedPaidByMeMinor).toBe(0)
    expect(summary.sharedPaidByOtherMinor).toBe(200)
  })

  it('看不到的私人交易不影響我的月結', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [
        tx({ attribution: 'self', baseAmountMinor: 999, payerUserId: HER, walletId: 'her-wallet' }),
      ],
    })

    expect(summary.expenseMinor).toBe(0)
    expect(summary.transactionCount).toBe(0)
  })

  it('分類加總依金額由大到小', () => {
    const summary = summariseMonth({
      viewerUserId: ME,
      transactions: [
        tx({ id: 'a', categoryId: 'food', baseAmountMinor: 100 }),
        tx({ id: 'b', categoryId: 'travel', baseAmountMinor: 900 }),
        tx({ id: 'c', categoryId: 'food', baseAmountMinor: 50 }),
      ],
    })

    expect(summary.byCategory).toEqual([
      { categoryId: 'travel', expenseMinor: 900 },
      { categoryId: 'food', expenseMinor: 150 },
    ])
  })
})
