import { router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { supabase } from '../../data/supabase'
import { useAuth } from '../../features/auth/AuthProvider'
import { Button } from '../../ui/components/Button'
import { Screen } from '../../ui/components/Screen'
import { TextField } from '../../ui/components/TextField'
import { colors } from '../../ui/tokens/colors'
import { radius, spacing } from '../../ui/tokens/spacing'
import { text } from '../../ui/tokens/typography'

/**
 * 配對（PROJECT.md §6.10）：一組情侶一個 couple。
 *
 * - 建立：supabase.rpc('app_create_couple') 取得邀請碼，把碼給另一半。
 * - 加入：supabase.rpc('app_join_couple', { p_code })。
 * - 兩者成功後都 await refreshCouple()，再由 router 重新判斷要去的頁面。
 */

type PairMode = 'choose' | 'create' | 'join'

export default function PairScreen() {
  const { refreshCouple, signOut } = useAuth()
  const [mode, setMode] = useState<PairMode>('choose')
  const [inviteCode, setInviteCode] = useState<string | null>(null)
  const [codeInput, setCodeInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleCreateCouple() {
    setBusy(true)
    setError(null)
    try {
      const { data, error: rpcError } = await supabase.rpc('app_create_couple')
      if (rpcError) {
        setError(rpcError.message)
        return
      }
      const code: string | null = typeof data === 'string' ? data : null
      if (!code) {
        setError('建立配對失敗，請稍後再試。')
        return
      }
      setInviteCode(code)
      // 建立後已經有 couple，先把狀態更新，畫面上仍保留邀請碼給另一半。
      await refreshCouple()
    } catch {
      setError('建立配對失敗，請確認網路連線後再試。')
    } finally {
      setBusy(false)
    }
  }

  async function handleJoinCouple() {
    const code = codeInput.trim()
    if (!code) {
      setError('請輸入邀請碼。')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const { error: rpcError } = await supabase.rpc('app_join_couple', { p_code: code })
      if (rpcError) {
        setError(rpcError.message)
        return
      }
      await refreshCouple()
      router.replace('/')
    } catch {
      setError('加入配對失敗，請確認邀請碼是否正確。')
    } finally {
      setBusy(false)
    }
  }

  async function handleSignOut() {
    setBusy(true)
    try {
      await signOut()
    } catch {
      // 即使登出請求失敗，也把使用者帶回登入頁，避免卡在配對頁。
    } finally {
      setBusy(false)
    }
    router.replace('/login')
  }

  if (inviteCode !== null) {
    return (
      <Screen scroll>
        <View style={styles.header}>
          <Text style={styles.title}>配對成功</Text>
          <Text style={styles.description}>
            把下面的邀請碼交給另一半，請對方登入後在「配對」頁選「加入配對」並輸入這組碼。
          </Text>
        </View>

        <View style={styles.codeCard}>
          <Text style={styles.codeLabel}>邀請碼</Text>
          <Text style={styles.codeValue} selectable>
            {inviteCode}
          </Text>
          <Text style={styles.codeHint}>邀請碼只給另一半，不要公開分享。</Text>
        </View>

        <View style={styles.actions}>
          <Button label="開始使用" onPress={() => router.replace('/')} />
        </View>
      </Screen>
    )
  }

  if (mode === 'create') {
    return (
      <Screen scroll>
        <View style={styles.header}>
          <Text style={styles.title}>建立配對</Text>
          <Text style={styles.description}>
            建立後會產生一組邀請碼，交給另一半輸入即可共同使用同一個空間。
          </Text>
        </View>

        <View style={styles.actions}>
          <Button label="產生邀請碼" onPress={handleCreateCouple} loading={busy} disabled={busy} />
          <Button label="返回" variant="ghost" onPress={() => setMode('choose')} disabled={busy} />
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      </Screen>
    )
  }

  if (mode === 'join') {
    return (
      <Screen scroll>
        <View style={styles.header}>
          <Text style={styles.title}>加入配對</Text>
          <Text style={styles.description}>
            輸入另一半在「建立配對」頁拿到的邀請碼。
          </Text>
        </View>

        <View style={styles.actions}>
          <TextField
            label="邀請碼"
            value={codeInput}
            onChangeText={setCodeInput}
            placeholder="請輸入邀請碼"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button label="加入配對" onPress={handleJoinCouple} loading={busy} disabled={busy} />
          <Button label="返回" variant="ghost" onPress={() => setMode('choose')} disabled={busy} />
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      </Screen>
    )
  }

  return (
    <Screen scroll>
      <View style={styles.header}>
        <Text style={styles.title}>配對</Text>
        <Text style={styles.description}>
          你和另一半需要先配對，配對後才能共用日曆、旅行與生活資料。
        </Text>
      </View>

      <View style={styles.actions}>
        <Button
          label="建立新的配對"
          onPress={() => {
            setError(null)
            setMode('create')
          }}
        />
        <Button
          label="加入現有配對"
          variant="secondary"
          onPress={() => {
            setError(null)
            setMode('join')
          }}
        />
        <Button label="登出" variant="ghost" onPress={handleSignOut} disabled={busy} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { gap: spacing.sm, paddingTop: spacing.xxl, paddingBottom: spacing.xl },
  title: { ...text.heading },
  description: { ...text.body, color: colors.textMuted },
  actions: { gap: spacing.md },
  codeCard: {
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  codeLabel: { ...text.caption },
  codeValue: {
    ...text.heading,
    letterSpacing: 4,
    color: colors.primary,
  },
  codeHint: { ...text.caption },
  error: { ...text.caption, color: colors.danger },
})
