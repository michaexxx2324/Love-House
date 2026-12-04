import { useCallback, useEffect, useMemo, useState } from 'react'

import { listCoupleMemberIds } from '../../data/repos/couple'
import { memberProfileRepo } from '../../data/repos/profiles'
import type { MemberProfile } from '../../data/repos/types'
import { personLabel } from '../../lib/people'

/**
 * 「我／對方」的顯示名稱（PROJECT.md §4.1、2026-12-04）。
 *
 * 為什麼放在 ui/hooks 而不是某個 feature：
 * 日曆（顯示篩選）、生活（待辦指派）、記帳（共同支出／目標存款／旅行結算）
 * 都要同一組名稱，而 §8 架構紀律 1 禁止 features/* 互相 import；
 * 依 §8「共用邏輯下沉到 ui/、lib/」把這個跨 feature 的資料 hook 放在 ui/。
 *
 * 行為：
 * - 一次載入「成員 id」＋「名稱列」（各自 RLS，失敗時退回 fallback）。
 * - 未設定名稱的人不回空字串，直接用「我／對方」。
 * - reload() 讓設定頁儲存後即時更新呼叫它的畫面。
 */

export interface PeopleNames {
  readonly viewerUserId: string | null
  readonly partnerUserId: string | null
  /** 未設定的原始值（null）；設定頁用來分辨「未設定」與「名字就叫我」。 */
  readonly viewerNameRaw: string | null
  readonly partnerNameRaw: string | null
  /** 顯示用：有自訂名稱用自訂，否則「我」／「對方」。 */
  readonly viewerName: string
  readonly partnerName: string
  readonly partnerKnown: boolean
  readonly reload: () => void
}

interface NamesState {
  readonly partnerUserId: string | null
  readonly profiles: readonly MemberProfile[]
}

const EMPTY_STATE: NamesState = { partnerUserId: null, profiles: [] }

export function usePeopleNames(viewerUserId: string | null): PeopleNames {
  const [state, setState] = useState<NamesState>(EMPTY_STATE)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (viewerUserId === null) {
      setState(EMPTY_STATE)
      return
    }

    let cancelled = false

    void (async () => {
      try {
        const [memberIds, profiles] = await Promise.all([
          listCoupleMemberIds(),
          memberProfileRepo.list(),
        ])
        if (cancelled) return
        setState({
          partnerUserId: memberIds.find((id) => id !== viewerUserId) ?? null,
          profiles,
        })
      } catch {
        // 名稱不是致命資料：載入失敗就沿用 fallback，不讓整個畫面掛掉。
        if (!cancelled) setState((previous) => ({ ...previous, profiles: [] }))
      }
    })()

    return () => {
      cancelled = true
    }
  }, [viewerUserId, tick])

  const reload = useCallback(() => setTick((current) => current + 1), [])

  const viewerNameRaw = useMemo(
    () =>
      state.profiles.find((profile) => profile.userId === viewerUserId)?.displayName ?? null,
    [state.profiles, viewerUserId],
  )
  const partnerNameRaw = useMemo(
    () =>
      state.profiles.find((profile) => profile.userId === state.partnerUserId)?.displayName ??
      null,
    [state.profiles, state.partnerUserId],
  )

  return {
    viewerUserId,
    partnerUserId: state.partnerUserId,
    viewerNameRaw,
    partnerNameRaw,
    viewerName: personLabel(viewerNameRaw, '我'),
    partnerName: personLabel(partnerNameRaw, '對方'),
    partnerKnown: state.partnerUserId !== null,
    reload,
  }
}
