import 'react-native-url-polyfill/auto'

import AsyncStorage from '@react-native-async-storage/async-storage'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Supabase 客戶端。
 *
 * 只使用 anon key（公開資訊），真正的權限由 RLS 決定（PROJECT.md §6.10）。
 * service_role key 永遠不得出現在 app 內（§5-N10）。
 */

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? ''

export const isSupabaseConfigured = /^https:\/\/.+\.supabase\.co$/.test(url) && anonKey.length > 20

// 未設定時用佔位值建立 client，讓 UI 可以顯示「請先設定 .env」而不是整個 app 崩潰。
const PLACEHOLDER_URL = 'https://placeholder.supabase.co'
const PLACEHOLDER_KEY = 'placeholder-anon-key'

export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured ? url : PLACEHOLDER_URL,
  isSupabaseConfigured ? anonKey : PLACEHOLDER_KEY,
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      // 手機 app 不使用 URL 回跳，OTP 由使用者輸入
      detectSessionInUrl: false,
    },
  },
)
