import type { ChoiceOption } from './options'
import type { CalendarOccurrence } from './types'

/**
 * 日曆的「顯示誰的行程」篩選（PROJECT.md §4.1、2026-12-04 使用者要求）。
 *
 * 背景（重要，不要誤解）：
 * - 資料層**仍然是兩人共享**（Q26）：所有事件都存在同一個 couple 日曆，
 *   RLS 只看 couple 邊界，沒有「私人事件」。
 * - 這裡只是**顯示篩選**：用事件的建立者（owner_id）把畫面分成「我／對方」。
 *   不改任何資料、不影響對方看得到什麼。
 * - 為什麼用建立者而不是「參與者」：資料模型沒有 attendees（§7.2），
 *   在先進的需求之前，用「誰建立」當作「誰的日曆」是最誠實的近似。
 *
 * 篩選是純函式：畫面只負責把結果交給月格與當日列表。
 */

export type CreatorFilter = 'all' | 'me' | 'partner'

export const CREATOR_FILTERS: readonly CreatorFilter[] = ['all', 'me', 'partner']

/**
 * 篩選晶片。對方 id 還拿不到時（未配對或成員讀取失敗）不顯示「對方」，
 * 避免使用者選了一個永遠空白的日曆。
 * 顯示名稱由 ui/hooks/usePeopleNames 提供；未設定時退回「我／對方」。
 */
export function creatorFilterOptions(
  partnerKnown: boolean,
  viewerLabel = '我',
  partnerLabel = '對方',
): readonly ChoiceOption<CreatorFilter>[] {
  const options: ChoiceOption<CreatorFilter>[] = [
    { value: 'all', label: '全部' },
    { value: 'me', label: viewerLabel },
  ]
  if (partnerKnown) options.push({ value: 'partner', label: partnerLabel })
  return options
}

export function creatorFilterLabel(
  filter: CreatorFilter,
  viewerLabel = '我',
  partnerLabel = '對方',
): string {
  if (filter === 'me') return viewerLabel
  if (filter === 'partner') return partnerLabel
  return '全部'
}

/**
 * 依建立者過濾「日期 → 發生列表」。
 *
 * - 'all'：原樣回傳（不複製，讓畫面少一次配置）。
 * - 'me'／'partner'：只留該建立者的發生；空的日期直接移除，
 *   讓「本月還沒有行程」的判斷不會被空陣列欺騙。
 * - 身分未載入（null）時回空 Map：寧可短暫空白，也不要顯示錯的人的行程。
 */
export function filterOccurrencesByCreator(
  byDate: ReadonlyMap<string, readonly CalendarOccurrence[]>,
  filter: CreatorFilter,
  viewerUserId: string | null,
  partnerUserId: string | null,
): ReadonlyMap<string, readonly CalendarOccurrence[]> {
  if (filter === 'all') return byDate

  const ownerId = filter === 'me' ? viewerUserId : partnerUserId
  if (ownerId === null) return new Map()

  const filtered = new Map<string, readonly CalendarOccurrence[]>()
  for (const [dateKey, occurrences] of byDate) {
    const kept = occurrences.filter((occurrence) => occurrence.event.ownerId === ownerId)
    if (kept.length > 0) filtered.set(dateKey, kept)
  }
  return filtered
}
