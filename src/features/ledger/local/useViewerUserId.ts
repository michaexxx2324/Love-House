import { useEffect, useState } from 'react'

import { supabase } from '../../../data/supabase'

/**
 * 目前登入者的 user id，用來把存款紀錄標成「自己／對方」。
 *
 * 為什麼要這個 hook：
 * - 畫面（local.tsx）目前沒有把 viewerUserId 傳給 GoalList；
 * - `features/*` 不得互相 import（§8 架構紀律 1），所以不能直接用 features/auth 的 useAuth；
 * - 只能向資料層（supabase client）問目前使用者，與 `data/repos/*` 內部的
 *   `getMyUserId()` 是同一個來源，只讀不寫。
 *
 * 若畫面之後把 viewerUserId 當 prop 傳進來（GoalList 的 `viewerUserId` prop），
 * 就不會再呼叫 auth（少一次網路請求）。
 *
 * 失敗時回 null：畫面會把建立者顯示成「未知」，不猜成「自己」。
 */
export function useViewerUserId(provided: string | null | undefined): string | null {
  const [userId, setUserId] = useState<string | null>(provided ?? null)

  useEffect(() => {
    if (provided !== undefined && provided !== null) {
      setUserId(provided)
      return
    }

    let cancelled = false

    void (async () => {
      try {
        const { data } = await supabase.auth.getUser()
        if (!cancelled) setUserId(data.user?.id ?? null)
      } catch {
        // 讀不到登入者不是致命錯誤：存款歷史仍可顯示，只是建立者標成「未知」。
        if (!cancelled) setUserId(null)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [provided])

  return userId
}
