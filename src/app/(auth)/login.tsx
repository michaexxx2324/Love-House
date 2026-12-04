import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { isSupabaseConfigured, supabase } from '../../data/supabase'
import { useAuth } from '../../features/auth/AuthProvider'
import { Button } from '../../ui/components/Button'
import { Screen } from '../../ui/components/Screen'
import { TextField } from '../../ui/components/TextField'
import { colors } from '../../ui/tokens/colors'
import { spacing } from '../../ui/tokens/spacing'
import { text } from '../../ui/tokens/typography'

/**
 * 登入 / 註冊（PROJECT.md §6.1 D7，2026-12-03 由 email OTP 改為 email + 密碼）。
 *
 * 為什麼改：Supabase 專案使用內建寄信服務時，**不能編輯信件範本**，
 * 因此無法把 6 位 OTP 塞進信件；加上內建寄信每小時只有 2 封。
 * 密碼登入完全不需要寄信，也不受這兩個限制。
 *
 * 前提：Supabase → Authentication → Sign In / Providers → Email
 * 要把 **Confirm email 關掉**，否則 signUp 不會回傳 session。
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD_LENGTH = 8

type Mode = 'signIn' | 'signUp'

/** 把 Supabase 的英文錯誤轉成看得懂的中文；認不出來就原文顯示，不假裝知道原因。 */
function describeAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) return '電子郵件或密碼不正確。'
  if (m.includes('user already registered')) return '這個電子郵件已經註冊過，請直接登入。'
  if (m.includes('password should be at least')) return '密碼太短，請至少用 8 個字元。'
  if (m.includes('rate limit') || m.includes('too many')) return '嘗試次數太多，請等幾分鐘再試。'
  if (m.includes('email not confirmed')) {
    return '這個帳號還需要驗證電子郵件。請到 Supabase 關閉「Confirm email」後再試。'
  }
  return message
}

export default function LoginScreen() {
  const { refreshCouple, status } = useAuth()
  const [mode, setMode] = useState<Mode>('signIn')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 驗證成功後認證狀態是非同步更新的；狀態一到位就導正，
  // 避免出現「已登入卻卡在登入頁」的競態。
  useEffect(() => {
    if (status === 'ready') {
      router.replace('/local')
    } else if (status === 'unpaired') {
      router.replace('/pair')
    }
  }, [status])

  function switchMode(next: Mode) {
    setMode(next)
    setError(null)
    setConfirmPassword('')
  }

  async function handleSubmit() {
    const target = email.trim()

    if (!EMAIL_PATTERN.test(target)) {
      setError('請輸入有效的電子郵件。')
      return
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`密碼至少需要 ${MIN_PASSWORD_LENGTH} 個字元。`)
      return
    }
    if (mode === 'signUp' && password !== confirmPassword) {
      setError('兩次輸入的密碼不一致。')
      return
    }

    setBusy(true)
    setError(null)
    try {
      if (mode === 'signUp') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: target,
          password,
        })
        if (signUpError) {
          setError(describeAuthError(signUpError.message))
          return
        }
        // 有 session = 即時可登入。沒有 session 通常是 Confirm email 還開著。
        if (!data.session) {
          setError(
            '帳號已建立，但 Supabase 仍要求驗證電子郵件。請到 Supabase 關閉「Confirm email」，或直接改用登入。',
          )
          return
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: target,
          password,
        })
        if (signInError) {
          setError(describeAuthError(signInError.message))
          return
        }
      }

      await refreshCouple()
      router.replace('/')
    } catch {
      setError('無法連線，請確認網路後再試。')
    } finally {
      setBusy(false)
    }
  }

  // 沒有設定 Supabase 時只顯示設定提示，不要讓任何按鈕假裝可用（也不崩潰）。
  if (!isSupabaseConfigured) {
    return (
      <Screen scroll>
        <View style={styles.header}>
          <Text style={styles.title}>尚未完成設定</Text>
          <Text style={styles.description}>
            app 目前沒有連上 Supabase，所以還不能登入。請在專案根目錄建立 .env，填入
            EXPO_PUBLIC_SUPABASE_URL 與 EXPO_PUBLIC_SUPABASE_ANON_KEY（內容可參考
            .env.example），然後重新啟動 app。
          </Text>
        </View>
      </Screen>
    )
  }

  const isSignUp = mode === 'signUp'

  return (
    <Screen scroll>
      <View style={styles.header}>
        <Text style={styles.title}>LoveHouse</Text>
        <Text style={styles.description}>
          {isSignUp
            ? '第一次使用：用電子郵件與密碼建立帳號。兩人各自一個帳號，之後再配對。'
            : '用電子郵件與密碼登入。忘了密碼請先找我重設（目前沒有自助重設）。'}
        </Text>
      </View>

      <View style={styles.form}>
        <TextField
          label="電子郵件"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          editable={!busy}
        />
        <TextField
          label="密碼"
          value={password}
          onChangeText={setPassword}
          placeholder={`至少 ${MIN_PASSWORD_LENGTH} 個字元`}
          secureTextEntry
          autoCapitalize="none"
          autoComplete={isSignUp ? 'new-password' : 'current-password'}
          textContentType={isSignUp ? 'newPassword' : 'password'}
          editable={!busy}
        />
        {isSignUp ? (
          <TextField
            label="確認密碼"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="再打一次"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!busy}
          />
        ) : null}

        <Button
          label={isSignUp ? '建立帳號' : '登入'}
          onPress={handleSubmit}
          loading={busy}
          disabled={busy}
        />

        <Button
          label={isSignUp ? '已經有帳號？改用登入' : '第一次使用？建立帳號'}
          variant="ghost"
          onPress={() => switchMode(isSignUp ? 'signIn' : 'signUp')}
          disabled={busy}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { gap: spacing.sm, paddingTop: spacing.xxl, paddingBottom: spacing.xl },
  title: { ...text.heading },
  description: { ...text.body, color: colors.textMuted },
  form: { gap: spacing.md },
  error: { ...text.caption, color: colors.danger },
})
