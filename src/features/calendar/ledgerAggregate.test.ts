import { describe, expect, it } from 'vitest'

import type { Category, Transaction, Wallet } from '../../data/repos/types'
import {
  activeWallets,
  buildLedgerByDate,
  categoryNameOf,
  displayCurrencyOf,
  monthDateRange,
} from './ledgerAggregate'
import type { DayLedgerSummary } from './ledgerAggregate'

const VIEWER = 'viewer-user'
const OTHER = 'other-user'

function makeTransaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'transaction-1',
    coupleId: 'couple-1',
    ledgerId: 'ledger-viewer',
    walletId: 'wallet-viewer-cash',
    categoryId: null,
    kind: 'expense',
    amountMinor: 10000,
    currency: 'HKD',
    fxRate: 1,
    baseAmountMinor: 10000,
    occurredOn: '2026-12-03',
    note: null,
    payerUserId: VIEWER,
    attribution: 'self',
    splitRatio: 0.5,
    visibilityScope: 'personal',
    ocrStatus: 'none',
    transferGroupId: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    version: 1,
    deletedAt: null,
    ...overrides,
  }
}

function makeWallet(overrides: Partial<Wallet> = {}): Wallet {
  return {
    id: 'wallet-1',
    coupleId: 'couple-1',
    ledgerId: 'ledger-viewer',
    ownerUserId: VIEWER,
    name: '現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'HKD',
    archived: false,
    version: 1,
    ...overrides,
  }
}

function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 'category-1',
    coupleId: 'couple-1',
    ledgerId: 'ledger-viewer',
    name: '飲食',
    kind: 'expense',
    icon: null,
    color: null,
    parentId: null,
    ...overrides,
  }
}

function aggregate(
  transactions: readonly Transaction[],
  tripLedgerIds: ReadonlySet<string> = new Set<string>(),
  viewerUserId = VIEWER,
): Map<string, DayLedgerSummary> {
  return buildLedgerByDate({ transactions, tripLedgerIds, viewerUserId })
}

function dayOf(byDate: Map<string, DayLedgerSummary>, dateKey: string): DayLedgerSummary {
  const day = byDate.get(dateKey)
  if (day === undefined) throw new Error(`預期 ${dateKey} 有帳目，但沒有`)
  return day
}

describe('buildLedgerByDate', () => {
  it('依日期分組，支出／收入分開加總，金額用我的份額', () => {
    const byDate = aggregate([
      // 共同支出 201.01，我付的 50／50：我的份額 = round(20101 × 0.5) = 10051
      makeTransaction({ id: 'shared', amountMinor: 20101, baseAmountMinor: 20101, attribution: 'shared' }),
      makeTransaction({ id: 'private', amountMinor: 5000, baseAmountMinor: 5000 }),
      makeTransaction({
        id: 'salary',
        kind: 'income',
        amountMinor: 300000,
        baseAmountMinor: 300000,
      }),
    ])

    const day = dayOf(byDate, '2026-12-03')
    expect(day.expenseMinor).toBe(15051)
    expect(day.incomeMinor).toBe(300000)
    expect(day.count).toBe(3)
    expect(day.shareMinorByTransactionId.get('shared')).toBe(10051)
    expect(day.shareMinorByTransactionId.get('private')).toBe(5000)
  })

  it('從對方角度看同一筆共同支出時，份額是剩下的那一半', () => {
    const byDate = aggregate(
      [
        makeTransaction({
          id: 'shared',
          amountMinor: 20101,
          baseAmountMinor: 20101,
          attribution: 'shared',
          payerUserId: VIEWER,
        }),
      ],
      new Set<string>(),
      OTHER,
    )

    // 尾數歸付款人：10051 + 10050 = 20101（§7.3-9）
    expect(dayOf(byDate, '2026-12-03').expenseMinor).toBe(10050)
  })

  it('排除旅行帳本的交易（§4.2.6 預設不計入）', () => {
    const tripLedgerIds = new Set(['ledger-trip'])
    const byDate = aggregate(
      [
        makeTransaction({ id: 'trip', ledgerId: 'ledger-trip', amountMinor: 88000, baseAmountMinor: 88000 }),
        makeTransaction({ id: 'personal', amountMinor: 12000, baseAmountMinor: 12000 }),
      ],
      tripLedgerIds,
    )

    const day = dayOf(byDate, '2026-12-03')
    expect(day.expenseMinor).toBe(12000)
    expect(day.transactions.map((transaction) => transaction.id)).toEqual(['personal'])
  })

  it('排除轉帳、軟刪除與未確認的 OCR（與月結規則一致）', () => {
    const byDate = aggregate([
      makeTransaction({ id: 'transfer', kind: 'transfer' }),
      makeTransaction({ id: 'deleted', deletedAt: '2026-12-03T12:00:00.000Z' }),
      makeTransaction({ id: 'ocr', ocrStatus: 'recognized' }),
      makeTransaction({ id: 'income', kind: 'income', amountMinor: 2000, baseAmountMinor: 2000 }),
    ])

    const day = dayOf(byDate, '2026-12-03')
    expect(day.expenseMinor).toBe(0)
    expect(day.incomeMinor).toBe(2000)
    expect(day.count).toBe(1)
    expect(day.transactions.map((transaction) => transaction.id)).toEqual(['income'])
  })

  it('我的份額是 0 的共同支出不列入（避免 0 元帳目列）', () => {
    const byDate = aggregate([
      makeTransaction({
        id: 'all-payer',
        attribution: 'shared',
        payerUserId: OTHER,
        // splitRatio 是「付款人承擔比例」；1 = 付款人全付，我的份額 0
        splitRatio: 1,
      }),
    ])

    expect(byDate.size).toBe(0)
  })

  it('別人的私人交易份額是 0，不會混進我的日曆（RLS 之外的第二道保險）', () => {
    const byDate = aggregate([
      makeTransaction({
        id: 'other-private',
        ledgerId: 'ledger-other',
        payerUserId: OTHER,
        attribution: 'self',
      }),
    ])

    expect(byDate.size).toBe(0)
  })

  it('不同日期分開統計', () => {
    const byDate = aggregate([
      makeTransaction({ id: 'day-1', occurredOn: '2026-12-01', amountMinor: 1000, baseAmountMinor: 1000 }),
      makeTransaction({ id: 'day-2', occurredOn: '2026-12-02', amountMinor: 2500, baseAmountMinor: 2500 }),
    ])

    expect(byDate.size).toBe(2)
    expect(dayOf(byDate, '2026-12-01').expenseMinor).toBe(1000)
    expect(dayOf(byDate, '2026-12-02').expenseMinor).toBe(2500)
  })

  it('同一天內依建立時間新到舊排序', () => {
    const byDate = aggregate([
      makeTransaction({ id: 'older', createdAt: '2026-12-03T08:00:00.000Z' }),
      makeTransaction({ id: 'newer', createdAt: '2026-12-03T09:00:00.000Z' }),
    ])

    expect(dayOf(byDate, '2026-12-03').transactions.map((transaction) => transaction.id)).toEqual([
      'newer',
      'older',
    ])
  })

  it('沒有交易時回空 Map', () => {
    expect(aggregate([]).size).toBe(0)
  })
})

describe('monthDateRange', () => {
  it('涵蓋當月第一天與最後一天', () => {
    expect(monthDateRange(2026, 11)).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(monthDateRange(2026, 0)).toEqual({ start: '2026-01-01', end: '2026-01-31' })
  })

  it('二月依閏年給出正確天數', () => {
    expect(monthDateRange(2024, 1).end).toBe('2024-02-29')
    expect(monthDateRange(2025, 1).end).toBe('2025-02-28')
  })
})

describe('錢包與分類的顯示輔助', () => {
  it('activeWallets 只留未歸檔', () => {
    const wallets = [
      makeWallet({ id: 'archived', archived: true }),
      makeWallet({ id: 'active' }),
    ]
    expect(activeWallets(wallets).map((wallet) => wallet.id)).toEqual(['active'])
  })

  it('displayCurrencyOf 取第一個未歸檔錢包的幣別，全部歸檔時退回第一個', () => {
    expect(
      displayCurrencyOf([
        makeWallet({ id: 'hkd', currency: 'HKD', archived: true }),
        makeWallet({ id: 'jpy', currency: 'JPY' }),
      ]),
    ).toBe('JPY')
    expect(displayCurrencyOf([makeWallet({ currency: 'TWD', archived: true })])).toBe('TWD')
    expect(displayCurrencyOf([])).toBe('HKD')
  })

  it('categoryNameOf 區分未分類、已找到與查不到的分類', () => {
    const categories = new Map([['category-food', makeCategory({ id: 'category-food' })]])
    expect(categoryNameOf(null, categories)).toBe('未分類')
    expect(categoryNameOf('category-food', categories)).toBe('飲食')
    expect(categoryNameOf('category-missing', categories)).toBe('其他分類')
  })
})
