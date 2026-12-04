import { describe, expect, it } from 'vitest'

import type { Category, Transaction } from '../../../data/repos/types'
import {
  categoryShareRows,
  convertToBaseMinor,
  dailySpendRows,
  reportableExpenses,
  totalExpenseMinor,
  tripLedgerTransactions,
} from './math'

const ME = 'user-me'
const HER = 'user-her'

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx',
    coupleId: 'couple',
    ledgerId: 'trip-ledger',
    walletId: 'wallet',
    categoryId: null,
    kind: 'expense',
    amountMinor: 1000,
    currency: 'HKD',
    fxRate: 1,
    baseAmountMinor: 1000,
    occurredOn: '2026-12-01',
    note: null,
    payerUserId: ME,
    attribution: 'shared',
    splitRatio: 0.5,
    visibilityScope: 'couple',
    ocrStatus: 'confirmed',
    transferGroupId: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    version: 1,
    deletedAt: null,
    ...overrides,
  }
}

function category(id: string, name: string): Category {
  return {
    id,
    coupleId: 'couple',
    ledgerId: 'trip-ledger',
    name,
    kind: 'expense',
    icon: null,
    color: null,
    parentId: null,
  }
}

describe('tripLedgerTransactions', () => {
  it('只留旅行帳本，排除其他帳本的可見 shared 交易', () => {
    const transactions = [
      tx({ id: 'trip-1' }),
      tx({ id: 'personal-shared', ledgerId: 'personal-ledger' }),
      tx({ id: 'her-shared', ledgerId: 'her-ledger', payerUserId: HER }),
    ]

    expect(tripLedgerTransactions(transactions, 'trip-ledger').map((item) => item.id)).toEqual([
      'trip-1',
    ])
  })

  it('同一筆出現兩次（未來的 UNION）也只算一次', () => {
    const transactions = [tx({ id: 'trip-1' }), tx({ id: 'trip-1' })]

    expect(tripLedgerTransactions(transactions, 'trip-ledger')).toHaveLength(1)
  })
})

describe('reportableExpenses', () => {
  it('只留支出，排除轉帳、未確認 OCR 與軟刪除', () => {
    const transactions = [
      tx({ id: 'a' }),
      tx({ id: 'b', kind: 'transfer' }),
      tx({ id: 'c', ocrStatus: 'recognized' }),
      tx({ id: 'd', deletedAt: '2026-12-02T00:00:00Z' }),
      tx({ id: 'e', kind: 'income' }),
    ]

    expect(reportableExpenses(transactions).map((item) => item.id)).toEqual(['a'])
  })
})

describe('totalExpenseMinor', () => {
  it('加總全額（兩人合計），不是我的份額', () => {
    expect(
      totalExpenseMinor([
        tx({ id: 'a', baseAmountMinor: 1200 }),
        tx({ id: 'b', baseAmountMinor: 800, payerUserId: HER, attribution: 'self' }),
      ]),
    ).toBe(2000)
  })
})

describe('categoryShareRows', () => {
  it('依金額由大到小分組，並算佔比', () => {
    const rows = categoryShareRows(
      [
        tx({ id: 'a', categoryId: 'food', baseAmountMinor: 600 }),
        tx({ id: 'b', categoryId: 'transport', baseAmountMinor: 300 }),
        tx({ id: 'c', categoryId: 'food', baseAmountMinor: 100 }),
      ],
      [category('food', '餐飲'), category('transport', '交通')],
    )

    expect(rows).toEqual([
      { categoryId: 'food', name: '餐飲', amountMinor: 700, ratio: 0.7 },
      { categoryId: 'transport', name: '交通', amountMinor: 300, ratio: 0.3 },
    ])
  })

  it('找不到分類或未分類時顯示「未分類」', () => {
    const rows = categoryShareRows(
      [tx({ id: 'a', categoryId: null, baseAmountMinor: 100 })],
      [],
    )
    expect(rows).toEqual([
      { categoryId: null, name: '未分類', amountMinor: 100, ratio: 1 },
    ])
  })

  it('沒有可計入的支出時回空陣列', () => {
    expect(categoryShareRows([tx({ kind: 'transfer' })], [])).toEqual([])
  })
})

describe('dailySpendRows', () => {
  it('依日期由舊到新，ratio 以最高單日為 1', () => {
    const rows = dailySpendRows([
      tx({ id: 'a', occurredOn: '2026-12-02', baseAmountMinor: 200 }),
      tx({ id: 'b', occurredOn: '2026-12-01', baseAmountMinor: 100 }),
      tx({ id: 'c', occurredOn: '2026-12-02', baseAmountMinor: 300 }),
    ])

    expect(rows).toEqual([
      { date: '2026-12-01', amountMinor: 100, ratio: 0.2 },
      { date: '2026-12-02', amountMinor: 500, ratio: 1 },
    ])
  })
})

describe('convertToBaseMinor', () => {
  it('同幣別時匯率 1 直接回原金額', () => {
    expect(convertToBaseMinor(1200, 'HKD', 1, 'HKD')).toBe(1200)
  })

  it('0 位小數的外幣要換算小數位（100 日圓 × 0.0523 = 523 HKD minor）', () => {
    expect(convertToBaseMinor(100, 'JPY', 0.0523, 'HKD')).toBe(523)
  })

  it('結算幣別是 0 位小數時也要換算（HK$10 × 15.5 = 155 日圓）', () => {
    expect(convertToBaseMinor(1000, 'HKD', 15.5, 'JPY')).toBe(155)
  })

  it('無效匯率回 null', () => {
    expect(convertToBaseMinor(100, 'JPY', 0, 'HKD')).toBeNull()
    expect(convertToBaseMinor(100, 'JPY', Number.NaN, 'HKD')).toBeNull()
  })
})
