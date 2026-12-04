import { supabase } from '../supabase'

/**
 * 配對相關的資料存取。
 *
 * 邀請碼存放在 `public.couples.invite_code`，由 RLS 的
 * `couples_select_own` 政策限制：只有該配對的成員讀得到自己的那一列。
 * 因此這裡不需要也不應該在客戶端過濾 couple_id —— 資料庫已經擋住。
 */

export interface CoupleSummary {
  readonly id: string
  readonly inviteCode: string
}

/**
 * 讀回目前配對的邀請碼。
 *
 * 為什麼需要這個函式：建立配對時邀請碼只顯示一次，離開畫面就找不回來。
 * 這在真實使用上會直接卡死（另一半還沒加入，碼卻沒了），
 * 所以設定頁要能隨時重新顯示。
 *
 * @returns 已配對時回傳邀請碼；尚未配對（或讀取失敗）回傳 null。
 */
export async function getMyCoupleInviteCode(): Promise<string | null> {
  const { data, error } = await supabase
    .from('couples')
    .select('invite_code')
    .maybeSingle<{ invite_code: string }>()

  if (error || !data) return null
  return data.invite_code
}

/**
 * 目前配對的成員 user id（最多兩筆）。
 *
 * 為什麼需要：生活模組的待辦可以「指派給對方」（PROJECT.md §4.3），
 * 但 couple_members 沒有顯示名稱，畫面只能把 id 對回「我／對方」。
 * 這裡只讀不寫；寫入仍只經 app_create_couple() / app_join_couple()。
 *
 * RLS（couple_members_select_same_couple）只回傳自己 couple 的成員，
 * 所以不需要帶 couple 條件，也不可能拿到別人的 id（§6.10）。
 *
 * 失敗時拋錯：呼叫方（useTodos）會退回「只知道目前使用者」的模式，
 * 仍然可以建立與勾選待辦，只是暫時不能指派給對方。
 */
export async function listCoupleMemberIds(): Promise<readonly string[]> {
  const { data, error } = await supabase.from('couple_members').select('user_id')

  if (error) throw error
  if (!data) return []

  const ids: string[] = []
  for (const row of data as readonly { readonly user_id: unknown }[]) {
    if (typeof row.user_id === 'string') ids.push(row.user_id)
  }
  return ids
}
