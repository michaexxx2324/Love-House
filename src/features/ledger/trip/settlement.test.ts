import { describe, expect, it } from 'vitest'

import type { Transaction } from '../../../data/repos/types'
import { settleTrip } from './settlement'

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

describe('settleTrip', () => {
  it('我付共同支出 201：尾數歸我，對方欠我 100', () => {
    const result = settleTrip([tx({ baseAmountMinor: 201 })], ME)

    expect(result.paidByMeMinor).toBe(201)
    expect(result.paidByOtherMinor).toBe(0)
    expect(result.myShareMinor).toBe(101)
    expect(result.otherShareMinor).toBe(100)
    expect(result.netMinor).toBe(100)
    expect(result.expenseTotalMinor).toBe(201)
  })

  it('對方付共同支出 400：我欠對方 200', () => {
    const result = settleTrip(
      [tx({ baseAmountMinor: 400, payerUserId: HER })],
      ME,
    )

    expect(result.paidByOtherMinor).toBe(400)
    expect(result.myShareMinor).toBe(200)
    expect(result.netMinor).toBe(-200)
  })

  it('只算我的支出不攤給對方', () => {
    const result = settleTrip([tx({ baseAmountMinor: 500, attribution: 'self' })], ME)

    expect(result.myShareMinor).toBe(500)
    expect(result.otherShareMinor).toBe(0)
    expect(result.netMinor).toBe(0)
  })

  it('對方自己買的東西不關我的事', () => {
    const result = settleTrip(
      [tx({ baseAmountMinor: 500, attribution: 'self', payerUserId: HER })],
      ME,
    )

    expect(result.paidByMeMinor).toBe(0)
    expect(result.myShareMinor).toBe(0)
    expect(result.otherShareMinor).toBe(500)
    expect(result.netMinor).toBe(0)
  })

  it('混合多筆：我付 1000、對方付 300，各半分攤 → 對方欠我 350', () => {
    const result = settleTrip(
      [
        tx({ id: 'a', baseAmountMinor: 1000 }),
        tx({ id: 'b', baseAmountMinor: 300, payerUserId: HER }),
      ],
      ME,
    )

    expect(result.paidByMeMinor).toBe(1000)
    expect(result.paidByOtherMinor).toBe(300)
    expect(result.myShareMinor).toBe(650)
    expect(result.otherShareMinor).toBe(650)
    expect(result.netMinor).toBe(350)
    expect(result.paidByMeMinor + result.paidByOtherMinor).toBe(result.expenseTotalMinor)
    expect(result.myShareMinor + result.otherShareMinor).toBe(result.expenseTotalMinor)
  })

  it('自訂 7:3：我付 1000、我承擔 70% → 對方欠我 300', () => {
    const result = settleTrip(
      [tx({ baseAmountMinor: 1000, splitRatio: 0.7 })],
      ME,
    )

    expect(result.myShareMinor).toBe(700)
    expect(result.otherShareMinor).toBe(300)
    expect(result.netMinor).toBe(300)
  })

  it('轉帳與未確認 OCR 不列入結算', () => {
    const result = settleTrip(
      [
        tx({ id: 'transfer', kind: 'transfer', baseAmountMinor: 900 }),
        tx({ id: 'ocr', ocrStatus: 'recognized', baseAmountMinor: 500 }),
        tx({ id: 'ok', baseAmountMinor: 100 }),
      ],
      ME,
    )

    expect(result.expenseTotalMinor).toBe(100)
    expect(result.netMinor).toBe(50)
  })

  it('沒有支出時全部為 0', () => {
    const result = settleTrip([], ME)

    expect(result).toEqual({
      paidByMeMinor: 0,
      paidByOtherMinor: 0,
      myShareMinor: 0,
      otherShareMinor: 0,
      netMinor: 0,
      expenseTotalMinor: 0,
    })
  })

  it('兩邊合計永遠等於原金額（含除不盡）', () => {
    const transactions = [
      tx({ id: 'a', baseAmountMinor: 333 }),
      tx({ id: 'b', baseAmountMinor: 101, payerUserId: HER }),
      tx({ id: 'c', baseAmountMinor: 77, splitRatio: 0.7 }),
    ]
    const result = settleTrip(transactions, ME)

    expect(result.myShareMinor + result.otherShareMinor).toBe(result.expenseTotalMinor)
    expect(result.paidByMeMinor + result.paidByOtherMinor).toBe(result.expenseTotalMinor)
  })
})
