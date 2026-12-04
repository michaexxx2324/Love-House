import type { GoalVisibility, Wallet } from '../../../data/repos/types'
import type { Minor } from '../../../lib/money'
import { formatMoney } from './format'
import type { SelectOption } from './types'

/**
 * 存錢目標介面的顯示文字與挑選規則（2026-12-03「共同存款／私人存款」改版）。
 *
 * 這裡只放純函式：
 * - 可見性（私人／共同）的 chips 與文案
 * - 存入／提出可以選哪些錢包
 * - 存款紀錄的金額方向與建立者說法
 *
 * 金額一律經 formatMoney（內部走 lib/money.formatMinor），不自己除 100
 * （§7.3-4：JPY／KRW 是 0 位小數）。
 */

/** 可見性 chips；順序與預設值一致（私人在前）。 */
export const GOAL_VISIBILITY_OPTIONS: readonly SelectOption<GoalVisibility>[] = [
  { label: '私人', value: 'personal' },
  { label: '共同', value: 'couple' },
]

/** chips 下方的說明；文案由需求指定，集中在這裡方便對照。 */
export const GOAL_VISIBILITY_HINT = '私人＝只有我看到；共同＝兩人都看到，也可以一起存。'

/**
 * 可見性標籤。
 *
 * 舊資料（0007 migration 之前的列）可能沒有 visibility，執行期會是 undefined；
 * 一律當成「私人」，不讓畫面出現空白徽章。
 */
export function goalVisibilityLabel(visibility: GoalVisibility | null | undefined): string {
  return visibility === 'couple' ? '共同' : '私人'
}

/** 是否為共同目標（兩人共享）。 */
export function isCoupleGoal(visibility: GoalVisibility | null | undefined): boolean {
  return visibility === 'couple'
}

/**
 * 存入／提出可以選的錢包：**未歸檔**且**屬於目前帳本**。
 *
 * `walletRepo.listByLedger` 已經只回傳該帳本的錢包，這裡再比一次 ledgerId 是
 * 防禦性檢查（避免日後改由上層傳入全部錢包時選到別的帳本）。
 * 歸檔錢包不再接受新交易（§7.3-6），所以不能拿來存錢。
 */
export function activeLedgerWallets(
  wallets: readonly Wallet[],
  ledgerId: string,
): readonly Wallet[] {
  return wallets.filter((wallet) => !wallet.archived && wallet.ledgerId === ledgerId)
}

/** 錢包下拉的顯示文字：名稱＋幣別，避免同名錢包分不出來。 */
export function walletOptionLabel(wallet: Wallet): string {
  return `${wallet.name}（${wallet.currency}）`
}

/**
 * 存款紀錄的金額：正數前面加「+」（綠）、負數用「-」（紅）。
 *
 * 用「+／-」而不是只靠顏色，色盲使用者也能分辨存入與提出。
 */
export function formatDepositAmount(amountMinor: Minor, currency: string): string {
  if (amountMinor === 0) return formatMoney(0, currency)
  const sign = amountMinor > 0 ? '+' : '-'
  return `${sign}${formatMoney(Math.abs(amountMinor), currency)}`
}

/**
 * 存款紀錄的建立者：自己／對方。
 *
 * 需要目前登入者的 user id 才能判斷；還沒拿到時誠實顯示「未知」，
 * 不猜成「自己」（存款可能真的是另一半記的）。
 */
export function depositCreatorLabel(
  createdBy: string,
  viewerUserId: string | null,
  viewerLabel = '自己',
  partnerLabel = '對方',
): string {
  if (viewerUserId === null) return '未知'
  return createdBy === viewerUserId ? viewerLabel : partnerLabel
}
