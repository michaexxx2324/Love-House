import type { Transaction, Wallet } from '../../data/repos/types'
import type { Minor } from '../money'

/**
 * 錢包餘額（PROJECT.md §7.3-2）。
 *
 * 餘額一律由「期初 + 交易」計算，**不允許使用者手動填當前餘額**——
 * 這是「帳目與餘額永遠對得上」的唯一保證。
 *
 * 符號規則：
 * - 支出：扣（amountMinor 為正，這裡取負）
 * - 收入：加
 * - 轉帳：amountMinor 已帶正負號（轉出負、轉入正），直接加
 */

function signedDelta(transaction: Transaction): Minor {
  switch (transaction.kind) {
    case 'income':
      return transaction.baseAmountMinor
    case 'expense':
      return -transaction.baseAmountMinor
    case 'transfer':
      // 轉帳由建立時寫入正負號，不再依 kind 推導方向。
      return transaction.amountMinor
    default:
      return 0
  }
}

/** 這筆交易是否影響錢包餘額（軟刪除與未確認 OCR 不算）。 */
export function affectsBalance(transaction: Transaction): boolean {
  if (transaction.deletedAt !== null) return false
  if (transaction.ocrStatus === 'recognized') return false
  return true
}

export function walletBalanceMinor(wallet: Wallet, transactions: readonly Transaction[]): Minor {
  let balance = wallet.openingBalanceMinor
  for (const transaction of transactions) {
    if (!affectsBalance(transaction)) continue
    if (transaction.walletId !== wallet.id) continue
    balance += signedDelta(transaction)
  }
  return balance
}

/** 多個錢包的合計（同一幣別才有意義；不同幣別請先換算）。 */
export function totalBalanceMinor(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
): Minor {
  return wallets.reduce((sum, wallet) => sum + walletBalanceMinor(wallet, transactions), 0)
}

/**
 * 對帳差額：實際餘額與計算餘額的差。
 * 差額要用「調整分錄」補，不是直接改餘額（§7.3-3）。
 */
export function reconciliationDeltaMinor(actualMinor: Minor, computedMinor: Minor): Minor {
  return actualMinor - computedMinor
}
