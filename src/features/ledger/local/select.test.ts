import { describe, expect, it } from 'vitest'

import type { Category, Transaction, Wallet } from '../../../data/repos/types'
import {
  categoryLabel,
  categoriesForTransactionForm,
  displayCurrencyOf,
  groupTransactionsByDate,
  hasMixedWalletCurrency,
  monthKeyOfDate,
  sortedWallets,
  transactionsInMonth,
  walletsForTransactionForm,
  withRetainedCategories,
  withoutTripLedger,
} from './select'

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
    payerUserId: 'me',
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

function wallet(overrides: Partial<Wallet>): Wallet {
  return {
    id: 'wallet',
    coupleId: 'couple',
    ledgerId: 'ledger',
    ownerUserId: 'me',
    name: '現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'HKD',
    archived: false,
    version: 1,
    ...overrides,
  }
}

function category(overrides: Partial<Category>): Category {
  return {
    id: 'category',
    coupleId: 'couple',
    ledgerId: 'ledger',
    name: '飲食',
    kind: 'expense',
    icon: null,
    color: null,
    parentId: null,
    ...overrides,
  }
}

describe('monthKeyOfDate', () => {
  it('取 YYYY-MM', () => {
    expect(monthKeyOfDate('2026-12-03')).toBe('2026-12')
  })
})

describe('transactionsInMonth', () => {
  it('只留本月、且以 occurredOn 判定歸屬（不看 createdAt）', () => {
    const lastMonthButCreatedThisMonth = tx({
      id: 'a',
      occurredOn: '2026-11-30',
      createdAt: '2026-12-01T00:00:00Z',
    })
    const thisMonthButCreatedLater = tx({
      id: 'b',
      occurredOn: '2026-12-01',
      createdAt: '2026-12-31T00:00:00Z',
    })

    const result = transactionsInMonth([lastMonthButCreatedThisMonth, thisMonthButCreatedLater], '2026-12')

    expect(result.map((row) => row.id)).toEqual(['b'])
  })

  it('排除軟刪除', () => {
    const deleted = tx({ id: 'deleted', deletedAt: '2026-12-04T00:00:00Z' })
    const alive = tx({ id: 'alive' })

    expect(transactionsInMonth([deleted, alive], '2026-12').map((row) => row.id)).toEqual(['alive'])
  })

  it('日期新到舊，同日再依建立時間新到舊', () => {
    const older = tx({ id: 'older', occurredOn: '2026-12-01' })
    const sameDayOlder = tx({ id: 'same-old', occurredOn: '2026-12-05', createdAt: '2026-12-05T01:00:00Z' })
    const sameDayNewer = tx({ id: 'same-new', occurredOn: '2026-12-05', createdAt: '2026-12-05T09:00:00Z' })

    const result = transactionsInMonth([older, sameDayOlder, sameDayNewer], '2026-12')

    expect(result.map((row) => row.id)).toEqual(['same-new', 'same-old', 'older'])
  })
})

describe('groupTransactionsByDate', () => {
  it('依日期分組、日期新到舊', () => {
    const groups = groupTransactionsByDate([
      tx({ id: 'a', occurredOn: '2026-12-01' }),
      tx({ id: 'b', occurredOn: '2026-12-05', createdAt: '2026-12-05T01:00:00Z' }),
      tx({ id: 'c', occurredOn: '2026-12-05', createdAt: '2026-12-05T02:00:00Z' }),
    ])

    expect(groups.map((group) => group.dateKey)).toEqual(['2026-12-05', '2026-12-01'])
    // 同一日期內：建立時間新的在前\n    expect(groups[0]?.transactions.map((row) => row.id)).toEqual(['c', 'b'])
  })
})

describe('displayCurrencyOf / hasMixedWalletCurrency', () => {
  it('取第一個未歸檔錢包的幣別，沒有錢包退回 HKD', () => {
    expect(displayCurrencyOf([])).toBe('HKD')
    expect(displayCurrencyOf([wallet({ currency: 'JPY' })])).toBe('JPY')
    expect(
      displayCurrencyOf([wallet({ id: 'a', currency: 'JPY', archived: true }), wallet({ id: 'b', currency: 'HKD' })]),
    ).toBe('HKD')
  })

  it('只有未歸檔錢包才算混用', () => {
    expect(hasMixedWalletCurrency([wallet({ currency: 'HKD' })])).toBe(false)
    expect(
      hasMixedWalletCurrency([wallet({ id: 'a', currency: 'HKD' }), wallet({ id: 'b', currency: 'JPY' })]),
    ).toBe(true)
    expect(
      hasMixedWalletCurrency([
        wallet({ id: 'a', currency: 'HKD' }),
        wallet({ id: 'b', currency: 'JPY', archived: true }),
      ]),
    ).toBe(false)
  })
})

describe('sortedWallets', () => {
  it('未歸檔在前', () => {
    const sorted = sortedWallets([
      wallet({ id: 'z', name: '舊', archived: true }),
      wallet({ id: 'a', name: '新' }),
    ])

    expect(sorted.map((row) => row.id)).toEqual(['a', 'z'])
  })
})

describe('categoryLabel', () => {
  it('未分類與找不到的分類都有中文說法', () => {
    const food: Category = {
      id: 'food',
      coupleId: 'c',
      ledgerId: 'l',
      name: '飲食',
      kind: 'expense',
      icon: null,
      color: null,
      parentId: null,
    }
    const categories: ReadonlyMap<string, Category> = new Map([['food', food]])

    expect(categoryLabel(null, categories)).toBe('未分類')
    expect(categoryLabel('food', categories)).toBe('飲食')
    expect(categoryLabel('missing', categories)).toBe('已刪除的分類')
  })
})

describe('withoutTripLedger', () => {
  it('排除旅行帳本的交易（§4.2.6 預設不含旅行支出）', () => {
    const mine = tx({ id: 'mine', ledgerId: 'personal-ledger' })
    const fromTrip = tx({ id: 'trip', ledgerId: 'trip-ledger' })

    const result = withoutTripLedger([mine, fromTrip], new Set(['trip-ledger']))

    expect(result.map((row) => row.id)).toEqual(['mine'])
  })

  it('沒有旅行帳本時原樣回傳（不複製陣列）', () => {
    const rows = [tx({ id: 'a' })]

    expect(withoutTripLedger(rows, new Set())).toBe(rows)
  })
})

describe('withRetainedCategories', () => {
  it('把已軟刪除的分類補回顯示清單，且不重複', () => {
    const food = category({ id: 'food', name: '飲食' })
    const deleted = category({ id: 'old', name: '舊分類' })

    const result = withRetainedCategories([food], [food, deleted])

    expect(result.map((item) => item.id)).toEqual(['food', 'old'])
    expect(result.find((item) => item.id === 'old')?.name).toBe('舊分類')
  })

  it('沒有保留清單時原樣回傳', () => {
    const food = category({ id: 'food' })
    const rows: readonly Category[] = [food]

    expect(withRetainedCategories(rows, [])).toBe(rows)
  })
})

describe('categoriesForTransactionForm', () => {
  it('新增交易只給未刪除的分類', () => {
    const food = category({ id: 'food' })
    const deleted = category({ id: 'old', name: '舊分類' })

    const result = categoriesForTransactionForm([food], [deleted], null)

    expect(result.map((item) => item.id)).toEqual(['food'])
  })

  it('編輯時只補回這一筆原本已刪除的分類，不帶入其他已刪除分類', () => {
    const food = category({ id: 'food' })
    const deleted = category({ id: 'old', name: '舊分類' })
    const otherDeleted = category({ id: 'other', name: '其他舊分類' })

    const result = categoriesForTransactionForm(
      [food],
      [deleted, otherDeleted],
      tx({ categoryId: 'old' }),
    )

    expect(result.map((item) => item.id)).toEqual(['food', 'old'])
  })

  it('連快取都沒有時用「已刪除的分類」替身保留 categoryId', () => {
    const result = categoriesForTransactionForm([], [], tx({ categoryId: 'missing' }))

    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe('missing')
    expect(result[0]?.name).toBe('已刪除的分類')
    expect(result[0]?.kind).toBe('expense')
  })

  it('原本的分類仍在清單時不重複加入', () => {
    const food = category({ id: 'food' })
    const rows: readonly Category[] = [food]

    expect(categoriesForTransactionForm(rows, [], tx({ categoryId: 'food' }))).toBe(rows)
  })
})

describe('walletsForTransactionForm', () => {
  it('新增交易不含歸檔錢包', () => {
    const active = wallet({ id: 'active' })
    const archived = wallet({ id: 'old', archived: true })

    const result = walletsForTransactionForm([active, archived], null)

    expect(result.map((item) => item.id)).toEqual(['active'])
  })

  it('編輯時若原本的錢包已歸檔，仍放回選單', () => {
    const active = wallet({ id: 'active' })
    const archived = wallet({ id: 'old', archived: true })

    const result = walletsForTransactionForm([active, archived], tx({ walletId: 'old' }))

    expect(result.map((item) => item.id)).toEqual(['active', 'old'])
  })

  it('原本的錢包未歸檔時只回傳未歸檔清單', () => {
    const active = wallet({ id: 'active' })
    const archived = wallet({ id: 'old', archived: true })

    const result = walletsForTransactionForm([active, archived], tx({ walletId: 'active' }))

    expect(result.map((item) => item.id)).toEqual(['active'])
  })
})