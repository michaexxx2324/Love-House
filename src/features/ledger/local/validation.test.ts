import { describe, expect, it } from 'vitest'

import type { Category, Wallet } from '../../../data/repos/types'
import {
  isValidDateKey,
  validateGoalAdjustDraft,
  validateGoalDraft,
  validateTransactionDraft,
  validateWalletDraft,
} from './validation'
import type { GoalFormDraft, TransactionFormDraft, WalletFormDraft } from './types'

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

const BANK: Wallet = {
  ...WALLET,
  id: 'w-bank',
  name: '銀行',
  type: 'bank',
}

const ARCHIVED: Wallet = {
  ...WALLET,
  id: 'w-old',
  name: '舊錢包',
  archived: true,
}

const FOOD: Category = {
  id: 'c-food',
  coupleId: 'couple',
  ledgerId: 'ledger',
  name: '飲食',
  kind: 'expense',
  icon: null,
  color: null,
  parentId: null,
}

const SALARY: Category = {
  ...FOOD,
  id: 'c-salary',
  name: '薪水',
  kind: 'income',
}

const WALLETS: readonly Wallet[] = [WALLET, BANK, ARCHIVED]
const CATEGORIES: readonly Category[] = [FOOD, SALARY]

function draft(overrides: Partial<TransactionFormDraft>): TransactionFormDraft {
  return {
    amount: '128.50',
    currency: 'HKD',
    kind: 'expense',
    walletId: WALLET.id,
    toWalletId: BANK.id,
    categoryId: null,
    occurredOn: '2026-12-03',
    note: '',
    attribution: 'self',
    splitMode: 'half',
    customPercent: '50',
    fee: '',
    ...overrides,
  }
}

describe('isValidDateKey', () => {
  it('接受真實日期、拒絕不存在的日期與錯誤格式', () => {
    expect(isValidDateKey('2026-12-03')).toBe(true)
    expect(isValidDateKey('2024-02-29')).toBe(true)
    expect(isValidDateKey('2026-02-31')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-12-3')).toBe(false)
  })
})

describe('validateTransactionDraft', () => {
  it('支出：金額轉最小單位、預設 50/50、fxRate 由呼叫方補', () => {
    const result = validateTransactionDraft(draft({}), WALLETS, CATEGORIES)

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.input.amountMinor).toBe(12850)
    expect(result.input.kind).toBe('expense')
    expect(result.input.categoryId).toBeNull()
    expect(result.input.splitRatio).toBe(0.5)
    expect(result.input.note).toBeNull()
    expect(result.input.feeMinor).toBe(0)
  })

  it('金額超過幣別小數位要報錯，不默默四捨五入', () => {
    const result = validateTransactionDraft(draft({ amount: '12.345' }), WALLETS, CATEGORIES)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.amount).toContain('2 位小數')
  })

  it('JPY 不接受小數', () => {
    const result = validateTransactionDraft(
      draft({ amount: '100.5', currency: 'JPY' }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.amount).toContain('整數')
  })

  it('金額必須大於 0', () => {
    const result = validateTransactionDraft(draft({ amount: '0' }), WALLETS, CATEGORIES)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.amount).toBe('金額必須大於 0')
  })

  it('不能選已歸檔的錢包', () => {
    const result = validateTransactionDraft(
      draft({ walletId: ARCHIVED.id }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.walletId).toBeTruthy()
  })

  it('編輯既有交易時，只放行這一筆原本的已歸檔錢包', () => {
    const result = validateTransactionDraft(
      draft({ walletId: ARCHIVED.id }),
      WALLETS,
      CATEGORIES,
      { keepArchivedWalletIds: [ARCHIVED.id] },
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input.walletId).toBe(ARCHIVED.id)
  })

  it('分類的類型必須與交易類型一致（支出不能選收入分類）', () => {
    const result = validateTransactionDraft(
      draft({ categoryId: SALARY.id }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.categoryId).toContain('收入')
  })

  it('算兩人＋自訂比例 70% → splitRatio 0.7', () => {
    const result = validateTransactionDraft(
      draft({ attribution: 'shared', splitMode: 'custom', customPercent: '70' }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input.attribution).toBe('shared')
    expect(result.input.splitRatio).toBeCloseTo(0.7)
  })

  it('自訂比例超出 0–100 要報錯', () => {
    const result = validateTransactionDraft(
      draft({ attribution: 'shared', splitMode: 'custom', customPercent: '150' }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.customPercent).toBeTruthy()
  })

  it('轉帳：來源與目標不可相同，且不帶分類與分攤', () => {
    const same = validateTransactionDraft(
      draft({ kind: 'transfer', walletId: WALLET.id, toWalletId: WALLET.id }),
      WALLETS,
      CATEGORIES,
    )
    expect(same.ok).toBe(false)
    if (same.ok) return
    expect(same.errors.toWalletId).toBe('來源與目標錢包不能相同')

    const ok = validateTransactionDraft(
      draft({ kind: 'transfer', toWalletId: BANK.id, categoryId: FOOD.id, fee: '5' }),
      WALLETS,
      CATEGORIES,
    )
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.input.categoryId).toBeNull()
    expect(ok.input.attribution).toBe('self')
    expect(ok.input.feeMinor).toBe(500)
  })

  it('日期格式不對要報錯', () => {
    const result = validateTransactionDraft(
      draft({ occurredOn: '2026-02-31' }),
      WALLETS,
      CATEGORIES,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.occurredOn).toBe('請選擇交易日期')
  })
})

function walletDraft(overrides: Partial<WalletFormDraft>): WalletFormDraft {
  return {
    name: '現金',
    type: 'cash',
    currency: 'HKD',
    openingBalance: '0',
    ...overrides,
  }
}

describe('validateWalletDraft', () => {
  it('名稱去空白、期初可為負（信用卡欠款）', () => {
    const result = validateWalletDraft(walletDraft({ name: '  信用卡 ', openingBalance: '-1200' }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input.name).toBe('信用卡')
    expect(result.input.openingBalanceMinor).toBe(-120000)
  })

  it('空名稱要報錯', () => {
    const result = validateWalletDraft(walletDraft({ name: '   ' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.name).toBe('請輸入錢包名稱')
  })
})

function goalDraft(overrides: Partial<GoalFormDraft>): GoalFormDraft {
  return {
    name: '旅行基金',
    target: '20000',
    currency: 'HKD',
    targetDate: '',
    ...overrides,
  }
}

describe('validateGoalDraft', () => {
  it('留空期限＝不設期限', () => {
    const result = validateGoalDraft(goalDraft({}))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input.targetMinor).toBe(2000000)
    expect(result.input.targetDate).toBeNull()
  })

  it('目標金額必須大於 0', () => {
    const result = validateGoalDraft(goalDraft({ target: '0' }))

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.target).toBe('目標金額必須大於 0')
  })
})

describe('validateGoalAdjustDraft', () => {
  it('正數＝存入，轉成最小單位', () => {
    const result = validateGoalAdjustDraft('500', 'HKD', 100000)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input.deltaMinor).toBe(50000)
  })

  it('負數＝提出；不得超過已存金額', () => {
    const ok = validateGoalAdjustDraft('-200.50', 'HKD', 100000)
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.input.deltaMinor).toBe(-20050)

    const over = validateGoalAdjustDraft('-1200', 'HKD', 100000)
    expect(over.ok).toBe(false)
    if (over.ok) return
    expect(over.errors.amount).toContain('不能超過已存金額')
  })

  it('0、空白與格式錯誤都要中文提示', () => {
    const zero = validateGoalAdjustDraft('0', 'HKD', 100000)
    expect(zero.ok).toBe(false)
    if (zero.ok) return
    expect(zero.errors.amount).toContain('不能是 0')

    const empty = validateGoalAdjustDraft('   ', 'HKD', 100000)
    expect(empty.ok).toBe(false)
    if (empty.ok) return
    expect(empty.errors.amount).toContain('請輸入金額')

    const bad = validateGoalAdjustDraft('12.345', 'HKD', 100000)
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.errors.amount).toContain('2 位小數')
  })

  it('JPY 不接受小數', () => {
    const result = validateGoalAdjustDraft('100.5', 'JPY', 0)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.amount).toContain('整數')
  })
})
