import { supabase } from '../supabase'
import type { MemberProfile, MemberProfileRepo } from './types'

/**
 * 顯示名稱 repository（PROJECT.md §4.1、2026-12-04 使用者要求）。
 *
 * 資料在 0011_member_profiles.sql：
 * - 一人一筆，`user_id` 是 primary key。
 * - RLS：同 couple 可讀彼此的名稱；只有自己能寫自己的。
 * - 未建立列＝未設定名稱；畫面用 src/lib/people.ts 的 personLabel 退回「我／對方」。
 *
 * 名稱格式驗證在 src/lib/people.ts；這一層只負責存取，不重複規則。
 */

interface MemberProfileRow {
  readonly user_id: string
  readonly couple_id: string
  readonly display_name: string
  readonly version: number
  readonly updated_at: string
}

interface CoupleIdRow {
  readonly id: string
}

function rethrow(error: unknown): never {
  if (error instanceof Error) throw error
  throw new Error(String(error))
}

function toMemberProfile(row: MemberProfileRow): MemberProfile {
  return {
    userId: row.user_id,
    coupleId: row.couple_id,
    displayName: row.display_name,
    version: row.version,
    updatedAt: row.updated_at,
  }
}

async function getMyCoupleId(): Promise<string> {
  const { data, error } = await supabase
    .from('couples')
    .select('id')
    .maybeSingle<CoupleIdRow>()

  if (error) rethrow(error)
  if (!data) throw new Error('尚未配對：找不到 couple，無法讀取名稱（§4.2.8）')
  return data.id
}

async function getMyUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser()
  if (error) rethrow(error)
  if (!data.user) throw new Error('尚未登入：無法儲存名稱')
  return data.user.id
}

export const memberProfileRepo: MemberProfileRepo = {
  /** 目前 couple 的名稱列（最多兩筆；未設定的人沒有列）。 */
  async list(): Promise<readonly MemberProfile[]> {
    const { data, error } = await supabase
      .from('member_profiles')
      .select('*')
      .order('created_at', { ascending: true })
      .returns<MemberProfileRow[]>()

    if (error) rethrow(error)
    return (data ?? []).map(toMemberProfile)
  },

  /**
   * 建立或更新自己的名稱。
   *
   * 用 upsert（onConflict: user_id）：第一次設定就 insert，之後 update；
   * version 由 0011 的 app_bump_version() 在 update 時遞增，這裡不必自己算。
   * 只有自己的列寫得進去（RLS），呼叫方不必帶 user id。
   */
  async saveMyName(displayName: string): Promise<MemberProfile> {
    const [coupleId, userId] = await Promise.all([getMyCoupleId(), getMyUserId()])

    const { data, error } = await supabase
      .from('member_profiles')
      .upsert(
        { user_id: userId, couple_id: coupleId, display_name: displayName },
        { onConflict: 'user_id' },
      )
      .select('*')
      .single<MemberProfileRow>()

    if (error) rethrow(error)
    if (!data) throw new Error('儲存名稱失敗：資料庫未回傳資料')
    return toMemberProfile(data)
  },
}
