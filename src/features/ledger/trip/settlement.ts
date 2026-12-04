import type { Transaction } from '../../../data/repos/types'
import type { Minor } from '../../../lib/money'
import { computeSplit } from '../../../lib/report/attribution'
import { reportableExpenses } from './math'

/**
 * 旅行結算（PROJECT.md §4.2.3「旅行結算」、§4.2.5 分攤規則）。
 *
 * 與月度頁「共同支出區塊」的差別：月結只顯示統計、不做誰欠誰（Q28）；
 * 旅行頁要做「兩人各付多少、誰欠誰」，所以這裡是整趟旅行的結算。
 *
 * 規則：
 * - 只算已確認的支出（轉帳、未確認 OCR 不計入，沿用月底規則）。
 * - 誰付多少 = 該筆的 baseAmountMinor 全額（付款人錢包實際付出）。
 * - 誰該分擔多少 = attribution self 由付款人全額承擔；
 *   shared 依 splitRatio 拆分，尾數歸付款人（§7.3-9）。
 * - 兩人的合計永遠等於原金額（computeSplit 保證）。
 *
 * 兩人世界中「非我」就是另一半；若資料裡有第三個 payerUserId，
 * 一律視為對方（本專案配對上限兩人，§7.2 Membership）。
 */

export interface TripSettlement {
  /** 我實際付出的總額 */
  readonly paidByMeMinor: Minor
  /** 對方實際付出的總額 */
  readonly paidByOtherMinor: Minor
  /** 依分攤規則我應該承擔的總額 */
  readonly myShareMinor: Minor
  /** 依分攤規則對方應該承擔的總額 */
  readonly otherShareMinor: Minor
  /** 正數：對方應給我；負數：我應給對方；0：兩清 */
  readonly netMinor: Minor
  /** 這趟旅行計入結算的支出總額（全額） */
  readonly expenseTotalMinor: Minor
}

export function settleTrip(
  transactions: readonly Transaction[],
  viewerUserId: string,
): TripSettlement {
  let paidByMeMinor = 0
  let paidByOtherMinor = 0
  let myShareMinor = 0
  let otherShareMinor = 0
  let expenseTotalMinor = 0

  for (const transaction of reportableExpenses(transactions)) {
    const amount = transaction.baseAmountMinor
    const payerIsMe = transaction.payerUserId === viewerUserId

    const split =
      transaction.attribution === 'shared'
        ? computeSplit(amount, transaction.splitRatio)
        : { payer: amount, other: 0 }

    if (payerIsMe) {
      paidByMeMinor += amount
      myShareMinor += split.payer
      otherShareMinor += split.other
    } else {
      paidByOtherMinor += amount
      myShareMinor += split.other
      otherShareMinor += split.payer
    }

    expenseTotalMinor += amount
  }

  return {
    paidByMeMinor,
    paidByOtherMinor,
    myShareMinor,
    otherShareMinor,
    netMinor: paidByMeMinor - myShareMinor,
    expenseTotalMinor,
  }
}
