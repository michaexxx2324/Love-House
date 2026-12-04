import { describe, expect, it } from 'vitest'

import type { Category, Ledger, Transaction, TransactionKind, Wallet } from '../../../data/repos/types'
import {
  OTHER_CATEGORY_NAME,
  UNKNOWN_LEDGER_NAME,
  UNKNOWN_WALLET_NAME,
  buildExport,
  isExportable,
  summariseExport,
  toExportRows,
} from './exportRows'
import type { ExportDataset, ExportLedgerSource } from './exportRows'

const VIEWER = 'me'
const PARTNER = 'partner'

const PERSONAL_LEDGER: Ledger = {
  id: 'ledger-personal',
  coupleId: 'couple',
  kind: 'personal',
  ownerUserId: VIEWER,
  name: '我的帳本',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1,
}

const TRIP_LEDGER: Ledger = {
  ...PERSONAL_LEDGER,
  id: 'ledger-trip',
  kind: 'trip',
  ownerUserId: null,
  name: '東京 2026',
}

const CASH: Wallet = {
  id: 'wallet-cash',
  coupleId: 'couple',
  ledgerId: PERSONAL_LEDGER.id,
  ownerUserId: VIEWER,
  name: '現金',
  type: 'cash',
  openingBalanceMinor: 0,
  currency: 'HKD',
  archived: false,
  version: 1,
}

const TRIP_CARD: Wallet = {
  ...CASH,
  id: 'wallet-trip-card',
  ledgerId: TRIP_LEDGER.id,
  name: '旅行信用卡',
  type: 'credit',
  currency: 'JPY',
}

const FOOD: Category = {
  id: 'category-food',
  coupleId: 'couple',
  ledgerId: PERSONAL_LEDGER.id,
  name: '餐飲',
  kind: 'expense',
  icon: null,
  color: null,
  parentId: null,
}

const TRIP_CATEGORY: Category = {
  ...FOOD,
  id: 'category-trip',
  ledgerId: TRIP_LEDGER.id,
  name: '交通',
}

function tx(overrides: Partial<Transaction> & { readonly id: string }): Transaction {
  const base: Transaction = {
    id: overrides.id,
    coupleId: 'couple',
    ledgerId: PERSONAL_LEDGER.id,
    walletId: CASH.id,
    categoryId: FOOD.id,
    kind: 'expense',
    amountMinor: 10000,
    currency: 'HKD',
    fxRate: 1,
    baseAmountMinor: 10000,
    occurredOn: '2026-12-01',
    note: null,
    payerUserId: VIEWER,
    attribution: 'self',
    splitRatio: 0.5,
    visibilityScope: 'personal',
    ocrStatus: 'none',
    transferGroupId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    deletedAt: null,
  }
  return { ...base, ...overrides }
}

function source(
  ledger: Ledger,
  transactions: readonly Transaction[],
  wallets: readonly Wallet[] = [CASH],
  categories: readonly Category[] = [FOOD],
): ExportLedgerSource {
  return { ledger, transactions, wallets, categories }
}

function dataset(sources: readonly ExportLedgerSource[]): ExportDataset {
  return { viewerUserId: VIEWER, sources }
}

describe('isExportable', () => {
  it('軟刪除不匯出，其餘（含轉帳、OCR 未確認）照匯', () => {
    expect(isExportable(tx({ id: 'a' }))).toBe(true)
    expect(isExportable(tx({ id: 'b', kind: 'transfer' }))).toBe(true)
    expect(isExportable(tx({ id: 'c', ocrStatus: 'recognized' }))).toBe(true)
    expect(isExportable(tx({ id: 'd', deletedAt: '2026-12-02T00:00:00.000Z' }))).toBe(false)
  })
})

describe('toExportRows — 名稱映射', () => {
  it('分類、錢包、帳本名稱都要填', () => {
    const rows = toExportRows(dataset([source(PERSONAL_LEDGER, [tx({ id: 'a' })])]))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      occurredOn: '2026-12-01',
      kind: 'expense',
      ledgerName: '我的帳本',
      walletName: '現金',
      categoryName: '餐飲',
      note: null,
      amountMinor: 10000,
      currency: 'HKD',
      fxRate: 1,
      shareMinor: 10000,
      attribution: 'self',
      ocrStatus: 'none',
    })
  })

  it('查不到錢包名 → 未知錢包', () => {
    const rows = toExportRows(
      dataset([source(PERSONAL_LEDGER, [tx({ id: 'a', walletId: 'missing-wallet' })])]),
    )
    expect(rows[0]?.walletName).toBe(UNKNOWN_WALLET_NAME)
  })

  it('有 categoryId 但查不到（例如對方的分類）→ 其他分類', () => {
    const rows = toExportRows(
      dataset([source(PERSONAL_LEDGER, [tx({ id: 'a', categoryId: 'missing-category' })])]),
    )
    expect(rows[0]?.categoryName).toBe(OTHER_CATEGORY_NAME)
  })

  it('交易本來就沒有分類 → null（CSV 會顯示「未分類」）', () => {
    const rows = toExportRows(
      dataset([source(PERSONAL_LEDGER, [tx({ id: 'a', categoryId: null })])]),
    )
    expect(rows[0]?.categoryName).toBeNull()
  })

  it('帳本查不到（對方的個人帳本，我看不到名稱）→ 未知帳本', () => {
    const rows = toExportRows(
      dataset([source(PERSONAL_LEDGER, [tx({ id: 'a', ledgerId: 'partner-ledger' })])]),
    )
    expect(rows[0]?.ledgerName).toBe(UNKNOWN_LEDGER_NAME)
  })
})

describe('toExportRows — 多帳本與去重', () => {
  it('旅行帳本的交易用旅行帳本的名字與錢包／分類', () => {
    const tripTransaction = tx({
      id: 'trip-1',
      ledgerId: TRIP_LEDGER.id,
      walletId: TRIP_CARD.id,
      categoryId: TRIP_CATEGORY.id,
      currency: 'JPY',
      amountMinor: 1500,
      baseAmountMinor: 1500,
      attribution: 'shared',
      visibilityScope: 'couple',
    })

    const rows = toExportRows(
      dataset([
        // 個人帳本的查詢會回傳 couple 可見交易（含旅行帳本），這裡刻意重複放一次。
        source(PERSONAL_LEDGER, [tripTransaction]),
        source(TRIP_LEDGER, [tripTransaction], [TRIP_CARD], [TRIP_CATEGORY]),
      ]),
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      ledgerName: '東京 2026',
      walletName: '旅行信用卡',
      categoryName: '交通',
      currency: 'JPY',
      amountMinor: 1500,
    })
  })

  it('同一個 id 只出現一次（去重以先出現的來源為準）', () => {
    const shared = tx({ id: 'dup', attribution: 'shared', visibilityScope: 'couple' })
    const rows = toExportRows(
      dataset([source(PERSONAL_LEDGER, [shared]), source(TRIP_LEDGER, [shared])]),
    )
    expect(rows).toHaveLength(1)
  })
})

describe('toExportRows — 排序與轉帳', () => {
  it('日期新到舊；同日依建立時間新到舊', () => {
    const rows = toExportRows(
      dataset([
        source(PERSONAL_LEDGER, [
          tx({ id: 'old', occurredOn: '2026-11-01', amountMinor: 100, baseAmountMinor: 100 }),
          tx({
            id: 'new-late',
            occurredOn: '2026-12-02',
            createdAt: '2026-12-02T10:00:00.000Z',
            amountMinor: 200,
            baseAmountMinor: 200,
          }),
          tx({
            id: 'new-early',
            occurredOn: '2026-12-02',
            createdAt: '2026-12-02T09:00:00.000Z',
            amountMinor: 300,
            baseAmountMinor: 300,
          }),
        ]),
      ]),
    )
    expect(rows.map((row) => row.occurredOn)).toEqual(['2026-12-02', '2026-12-02', '2026-11-01'])
    // 同一天：10:00 那筆（200）在 09:00 那筆（300）前面
    expect(rows.map((row) => row.amountMinor)).toEqual([200, 300, 100])
  })

  it('轉帳兩腿照樣匯出，且保留正負號', () => {
    const rows = toExportRows(
      dataset([
        source(PERSONAL_LEDGER, [
          tx({
            id: 'leg-out',
            kind: 'transfer',
            amountMinor: -50000,
            baseAmountMinor: 50000,
            transferGroupId: 'group',
            categoryId: null,
          }),
          tx({
            id: 'leg-in',
            kind: 'transfer',
            amountMinor: 50000,
            baseAmountMinor: 50000,
            transferGroupId: 'group',
            categoryId: null,
          }),
        ]),
      ]),
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.amountMinor).sort((a, b) => a - b)).toEqual([-50000, 50000])
    expect(rows.every((row) => row.kind === 'transfer')).toBe(true)
  })
})

describe('summariseExport — 合計只算收支，用我的份額', () => {
  it('支出／收入合計排除轉帳與 OCR 未確認，shared 按分攤算', () => {
    const transactions: readonly Transaction[] = [
      // 私人支出：全額計入我的份額
      tx({ id: 'expense-self', kind: 'expense', amountMinor: 10000, baseAmountMinor: 10000 }),
      // 共同支出（我付）：我的份額 50%
      tx({
        id: 'expense-shared-mine',
        kind: 'expense',
        amountMinor: 20000,
        baseAmountMinor: 20000,
        attribution: 'shared',
        splitRatio: 0.5,
      }),
      // 共同支出（對方付）：我的份額 50%
      tx({
        id: 'expense-shared-partner',
        kind: 'expense',
        amountMinor: 30000,
        baseAmountMinor: 30000,
        payerUserId: PARTNER,
        attribution: 'shared',
        splitRatio: 0.5,
      }),
      // 收入：全額計入
      tx({ id: 'income', kind: 'income', amountMinor: 40000, baseAmountMinor: 40000 }),
      // 轉帳：匯出但不計入
      tx({ id: 'transfer-out', kind: 'transfer', amountMinor: -50000, baseAmountMinor: 50000 }),
      // OCR 未確認：匯出但不計入
      tx({
        id: 'ocr',
        kind: 'expense',
        amountMinor: 99999,
        baseAmountMinor: 99999,
        ocrStatus: 'recognized',
      }),
      // 軟刪除：不匯出也不計入
      tx({ id: 'deleted', deletedAt: '2026-12-02T00:00:00.000Z' }),
    ]

    const summary = summariseExport(dataset([source(PERSONAL_LEDGER, transactions)]))

    // 匯出筆數＝7 筆扣掉軟刪除 1 筆（含轉帳與 OCR 未確認）
    expect(summary.transactionCount).toBe(6)
    // 支出：10000 + 10000 + 15000
    expect(summary.expenseMinor).toBe(35000)
    // 收入：40000
    expect(summary.incomeMinor).toBe(40000)
  })

  it('非付款人看 shared 拿的是「對方承擔」的另一半（尾數歸付款人）', () => {
    const sharedOdd = tx({
      id: 'odd',
      kind: 'expense',
      amountMinor: 10001,
      baseAmountMinor: 10001,
      payerUserId: VIEWER,
      attribution: 'shared',
      splitRatio: 0.5,
    })

    const asViewer = summariseExport(dataset([source(PERSONAL_LEDGER, [sharedOdd])]))
    // Math.round(10001 * 0.5) = 5001 歸付款人
    expect(asViewer.expenseMinor).toBe(5001)

    const partnerView = summariseExport({
      viewerUserId: PARTNER,
      sources: [source(PERSONAL_LEDGER, [sharedOdd])],
    })
    expect(partnerView.expenseMinor).toBe(5000)
  })

  it('沒有交易時全部是 0', () => {
    expect(summariseExport(dataset([source(PERSONAL_LEDGER, [])]))).toEqual({
      transactionCount: 0,
      expenseMinor: 0,
      incomeMinor: 0,
    })
  })
})

describe('buildExport', () => {
  it('列數與預覽筆數一致，且每一列都對應一筆可匯出的交易', () => {
    const kinds: readonly TransactionKind[] = ['expense', 'income', 'transfer', 'expense']
    const transactions = kinds.map((kind, index) =>
      tx({
        id: `t-${index}-${kind}`,
        kind,
        amountMinor: kind === 'transfer' ? -1000 : 1000 * (index + 1),
        baseAmountMinor: 1000 * (index + 1),
        deletedAt: index === 3 ? '2026-12-02T00:00:00.000Z' : null,
      }),
    )

    const result = buildExport(dataset([source(PERSONAL_LEDGER, transactions)]))

    expect(result.totals.transactionCount).toBe(3)
    expect(result.rows).toHaveLength(3)
    expect(result.rows.map((row) => row.kind)).toEqual(['transfer', 'income', 'expense'])
  })
})
