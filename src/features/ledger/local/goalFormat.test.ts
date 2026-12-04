import { describe, expect, it } from 'vitest'

import type { Wallet } from '../../../data/repos/types'
import {
  activeLedgerWallets,
  depositCreatorLabel,
  formatDepositAmount,
  goalVisibilityLabel,
  isCoupleGoal,
  walletOptionLabel,
} from './goalFormat'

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

describe('goalVisibilityLabel', () => {
  it('couple 顯示共同，其餘（含舊資料 undefined）顯示私人', () => {
    expect(goalVisibilityLabel('couple')).toBe('共同')
    expect(goalVisibilityLabel('personal')).toBe('私人')
    expect(goalVisibilityLabel(undefined)).toBe('私人')
    expect(isCoupleGoal('couple')).toBe(true)
    expect(isCoupleGoal('personal')).toBe(false)
  })
})

describe('activeLedgerWallets', () => {
  it('只留未歸檔且屬於目前帳本的錢包', () => {
    const otherLedger: Wallet = { ...WALLET, id: 'w-other', ledgerId: 'other-ledger' }
    const archived: Wallet = { ...WALLET, id: 'w-old', archived: true }
    const result = activeLedgerWallets([WALLET, otherLedger, archived], 'ledger')
    expect(result.map((wallet) => wallet.id)).toEqual(['w-cash'])
  })

  it('沒有符合條件的錢包時回空清單', () => {
    expect(activeLedgerWallets([], 'ledger')).toEqual([])
  })
})

describe('walletOptionLabel', () => {
  it('名稱後帶幣別，避免同名錢包分不出來', () => {
    expect(walletOptionLabel(WALLET)).toBe('現金（HKD）')
  })
})

describe('formatDepositAmount', () => {
  it('存入加 +、提出加 -，金額經 formatMinor（HKD 2 位）', () => {
    expect(formatDepositAmount(50000, 'HKD')).toBe('+HKD 500.00')
    expect(formatDepositAmount(-20000, 'HKD')).toBe('-HKD 200.00')
  })

  it('JPY 沒有小數位', () => {
    expect(formatDepositAmount(500, 'JPY')).toBe('+JPY 500')
  })

  it('0 不帶方向符號', () => {
    expect(formatDepositAmount(0, 'HKD')).toBe('HKD 0.00')
  })
})

describe('depositCreatorLabel', () => {
  it('與目前登入者相同＝自己，不同＝對方', () => {
    expect(depositCreatorLabel('me', 'me')).toBe('自己')
    expect(depositCreatorLabel('partner', 'me')).toBe('對方')
  })

  it('可傳入自訂名稱（2026-12-04 顯示名稱）', () => {
    expect(depositCreatorLabel('me', 'me', 'Michael', 'Vivian')).toBe('Michael')
    expect(depositCreatorLabel('partner', 'me', 'Michael', 'Vivian')).toBe('Vivian')
    expect(depositCreatorLabel('me', null, 'Michael', 'Vivian')).toBe('未知')
  })

  it('還不知道登入者時顯示未知，不猜成自己', () => {
    expect(depositCreatorLabel('me', null)).toBe('未知')
  })
})
