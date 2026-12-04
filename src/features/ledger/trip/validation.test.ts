import { describe, expect, it } from 'vitest'

import type { Category, Wallet } from '../../../data/repos/types'
import {
  categoryOptions,
  parseFxRate,
  parsePercentRatio,
  validateExpenseForm,
  validateTripForm,
  walletOptions,
} from './validation'
import type { ExpenseFormValues, TripFormValues } from './validation'

const ME = 'user-me'
const HER = 'user-her'

function wallet(overrides: Partial<Wallet>): Wallet {
  return {
    id: 'wallet-me',
    coupleId: 'couple',
    ledgerId: 'trip-ledger',
    ownerUserId: ME,
    name: '旅途現金',
    type: 'cash',
    openingBalanceMinor: 0,
    currency: 'HKD',
    archived: false,
    version: 1,
    ...overrides,
  }
}

function expense(overrides: Partial<ExpenseFormValues>): ExpenseFormValues {
  return {
    amount: '100',
    currency: 'HKD',
    fxRate: '',
    occurredOn: '2026-12-01',
    categoryId: '',
    walletId: 'wallet-me',
    note: '',
    attribution: 'shared',
    splitPercent: '50',
    ...overrides,
  }
}

function tripValues(overrides: Partial<TripFormValues>): TripFormValues {
  return {
    name: '東京五日遊',
    destination: '東京',
    startsOn: '2026-12-01',
    endsOn: '2026-12-05',
    budget: '10000',
    settlementCurrency: 'HKD',
    fxMode: 'fixed',
    fixedFxRate: '0.0523',
    ...overrides,
  }
}

describe('validateTripForm', () => {
  it('固定匯率：建立 TripDraft，預算換成 minor', () => {
    const result = validateTripForm(tripValues({}))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toEqual({
      name: '東京五日遊',
      destination: '東京',
      startsOn: '2026-12-01',
      endsOn: '2026-12-05',
      budgetMinor: 1000000,
      fxMode: 'fixed',
      fixedFxRate: 0.0523,
      settlementCurrency: 'HKD',
    })
  })

  it('即時匯率：fixedFxRate 必須是 null（歷史以逐筆為準）', () => {
    const result = validateTripForm(tripValues({ fxMode: 'live', fixedFxRate: '9' }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.fixedFxRate).toBeNull()
  })

  it('名稱為空、結束日早於開始日、匯率為 0 都會擋下', () => {
    const result = validateTripForm(
      tripValues({ name: '  ', startsOn: '2026-12-05', endsOn: '2026-12-01', fixedFxRate: '0' }),
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.name).toBeDefined()
    expect(result.errors.endsOn).toBeDefined()
    expect(result.errors.fixedFxRate).toBeDefined()
  })

  it('同一天可以，沒有結束日也可以', () => {
    const sameDay = validateTripForm(tripValues({ endsOn: '2026-12-01' }))
    const openEnded = validateTripForm(tripValues({ endsOn: '' }))

    expect(sameDay.ok).toBe(true)
    expect(openEnded.ok).toBe(true)
    if (!openEnded.ok) return
    expect(openEnded.value.endsOn).toBeNull()
  })

  it('預算可留空；格式不對或 0 會擋下', () => {
    const empty = validateTripForm(tripValues({ budget: '' }))
    expect(empty.ok).toBe(true)
    if (!empty.ok) return
    expect(empty.value.budgetMinor).toBeNull()

    const tooPrecise = validateTripForm(tripValues({ budget: '12.345' }))
    expect(tooPrecise.ok).toBe(false)

    const zero = validateTripForm(tripValues({ budget: '0' }))
    expect(zero.ok).toBe(false)
  })

  it('未分類的 destination 會存成 null', () => {
    const result = validateTripForm(tripValues({ destination: '  ' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.destination).toBeNull()
  })
})

describe('validateExpenseForm', () => {
  const context = {
    settlementCurrency: 'HKD',
    wallets: [wallet({})],
    viewerUserId: ME,
  }

  it('同幣別：匯率固定 1，base 等於 amount', () => {
    const result = validateExpenseForm(expense({ amount: '1,234.56' }), context)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({
      walletId: 'wallet-me',
      categoryId: null,
      kind: 'expense',
      amountMinor: 123456,
      currency: 'HKD',
      fxRate: 1,
      baseAmountMinor: 123456,
      occurredOn: '2026-12-01',
      attribution: 'shared',
      splitRatio: 0.5,
    })
  })

  it('外幣用逐筆匯率換算小數位：100 JPY × 0.0523 = 523 HKD minor', () => {
    const result = validateExpenseForm(
      expense({ amount: '100', currency: 'JPY', fxRate: '0.0523', attribution: 'self' }),
      context,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.amountMinor).toBe(100)
    expect(result.value.fxRate).toBe(0.0523)
    expect(result.value.baseAmountMinor).toBe(523)
    expect(result.value.splitRatio).toBe(0.5)
  })

  it('自訂 70%：splitRatio = 0.7', () => {
    const result = validateExpenseForm(expense({ splitPercent: '70' }), context)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.splitRatio).toBe(0.7)
  })

  it('選別人的錢包會被擋下（記帳政策要求 payer 是自己）', () => {
    const result = validateExpenseForm(expense({}), {
      ...context,
      wallets: [wallet({ id: 'wallet-her', ownerUserId: HER })],
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.walletId).toBeDefined()
  })

  it('金額、匯率、比例、日期格式錯誤都給繁中訊息', () => {
    const badAmount = validateExpenseForm(expense({ amount: '12.345' }), context)
    expect(badAmount.ok).toBe(false)
    if (!badAmount.ok) expect(badAmount.errors.amount).toContain('2 位小數')

    const badRate = validateExpenseForm(
      expense({ currency: 'JPY', fxRate: 'abc' }),
      context,
    )
    expect(badRate.ok).toBe(false)
    if (!badRate.ok) expect(badRate.errors.fxRate).toBeDefined()

    const badPercent = validateExpenseForm(expense({ splitPercent: '120' }), context)
    expect(badPercent.ok).toBe(false)
    if (!badPercent.ok) expect(badPercent.errors.splitPercent).toBeDefined()

    const badDate = validateExpenseForm(expense({ occurredOn: '2026/12/01' }), context)
    expect(badDate.ok).toBe(false)
    if (!badDate.ok) expect(badDate.errors.occurredOn).toBeDefined()
  })

  it('編輯時可用原付款人的錢包，但不能換成別的付款人', () => {
    const herWallet = wallet({ id: 'wallet-her', ownerUserId: HER })

    const asPayer = validateExpenseForm(expense({ walletId: 'wallet-her' }), {
      ...context,
      wallets: [herWallet],
      walletOwnerUserId: HER,
    })
    expect(asPayer.ok).toBe(true)

    const mismatch = validateExpenseForm(expense({ walletId: 'wallet-her' }), {
      ...context,
      wallets: [herWallet],
      walletOwnerUserId: ME,
    })
    expect(mismatch.ok).toBe(false)
    if (mismatch.ok) return
    expect(mismatch.errors.walletId).toContain('付款人')
  })

  it('沒有錢包可選時 walletId 必填錯誤', () => {
    const result = validateExpenseForm(expense({ walletId: '' }), {
      ...context,
      wallets: [],
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.walletId).toBeDefined()
  })

  it('備註空白存成 null', () => {
    const result = validateExpenseForm(expense({ note: '   ' }), context)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.note).toBeNull()
  })
})

describe('輸入解析', () => {
  it('parseFxRate 只接受正數、最多 8 位小數', () => {
    expect(parseFxRate('0.0523')).toBe(0.0523)
    expect(parseFxRate('1')).toBe(1)
    expect(parseFxRate('0')).toBeNull()
    expect(parseFxRate('1.123456789')).toBeNull()
    expect(parseFxRate('')).toBeNull()
  })

  it('parsePercentRatio 回傳 0–1，超出範圍回 null', () => {
    expect(parsePercentRatio('50')).toBe(0.5)
    expect(parsePercentRatio('33.33')).toBe(0.3333)
    expect(parsePercentRatio('101')).toBeNull()
    expect(parsePercentRatio('abc')).toBeNull()
  })
})

describe('選單選項', () => {
  it('分類第一項是未分類，且只列支出分類', () => {
    const categories: Category[] = [
      {
        id: 'food',
        coupleId: 'couple',
        ledgerId: 'trip-ledger',
        name: '餐飲',
        kind: 'expense',
        icon: null,
        color: null,
        parentId: null,
      },
      {
        id: 'salary',
        coupleId: 'couple',
        ledgerId: 'trip-ledger',
        name: '薪水',
        kind: 'income',
        icon: null,
        color: null,
        parentId: null,
      },
    ]

    expect(categoryOptions(categories)).toEqual([
      { label: '未分類', value: '' },
      { label: '餐飲', value: 'food' },
    ])
  })

  it('錢包選項帶幣別', () => {
    expect(walletOptions([wallet({ name: '日圓現金', currency: 'JPY' })])).toEqual([
      { label: '日圓現金（JPY）', value: 'wallet-me' },
    ])
  })
})
