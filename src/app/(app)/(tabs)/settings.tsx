import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Share, StyleSheet, Switch, Text, View } from 'react-native'

import { getMyCoupleInviteCode } from '../../../data/repos/couple'
import { memberProfileRepo } from '../../../data/repos/profiles'
import { useAuth } from '../../../features/auth/AuthProvider'
import { isBiometricUnlockAvailable } from '../../../features/lock/LockGate'
import {
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  clearPin,
  isValidPin,
  readLockConfig,
  setLockEnabled as persistLockEnabled,
  setPin,
} from '../../../features/lock/lockStorage'
import { DISPLAY_NAME_MAX_LENGTH, validateDisplayName } from '../../../lib/people'
import { Button } from '../../../ui/components/Button'
import { Screen } from '../../../ui/components/Screen'
import { TextField } from '../../../ui/components/TextField'
import { usePeopleNames } from '../../../ui/hooks/usePeopleNames'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 設定分頁（PROJECT.md §6.8、§4.1 顯示名稱）：
 * 登入資訊、我的名稱、另一半名稱、配對 ID、應用鎖開關（PIN＋生物辨識）與登出。
 */

function InfoRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} selectable>
        {value}
      </Text>
    </View>
  )
}

export default function SettingsScreen() {
  const { email, coupleId, signOut, session } = useAuth()
  const viewerUserId = session?.user.id ?? null
  const people = usePeopleNames(viewerUserId)

  const [nameDraft, setNameDraft] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [nameBusy, setNameBusy] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [nameMessage, setNameMessage] = useState<string | null>(null)

  const [lockEnabled, setLockEnabled] = useState(false)
  const [hasPin, setHasPin] = useState(false)
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [pinFormOpen, setPinFormOpen] = useState(false)
  const [pinValue, setPinValue] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [pinError, setPinError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [inviteCode, setInviteCode] = useState<string | null>(null)
  const [inviteVisible, setInviteVisible] = useState(false)

  // 邀請碼只顯示一次會讓人卡死（另一半還沒加入就找不到碼），
  // 所以設定頁每次進來都重新讀一次。
  useEffect(() => {
    if (!coupleId) {
      setInviteCode(null)
      return
    }
    let cancelled = false
    void (async () => {
      const code = await getMyCoupleInviteCode()
      if (!cancelled) setInviteCode(code)
    })()
    return () => {
      cancelled = true
    }
  }, [coupleId])

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const [config, biometric] = await Promise.all([
        readLockConfig(),
        isBiometricUnlockAvailable(),
      ])
      if (cancelled) return
      setLockEnabled(config.enabled)
      setHasPin(config.hasPin)
      setBiometricAvailable(biometric)
    })()

    return () => {
      cancelled = true
    }
  }, [])

  /** 名稱欄位預填：只在使用者未手動改過時跟隨載入結果。 */
  useEffect(() => {
    if (nameTouched) return
    if (people.viewerNameRaw !== null) setNameDraft(people.viewerNameRaw)
  }, [people.viewerNameRaw, nameTouched])

  async function handleSaveName() {
    const result = validateDisplayName(nameDraft)
    if (!result.ok) {
      setNameError(result.error)
      setNameMessage(null)
      return
    }

    setNameBusy(true)
    setNameError(null)
    setNameMessage(null)
    try {
      await memberProfileRepo.saveMyName(result.value)
      people.reload()
      setNameMessage('名稱已儲存；日曆、待辦與記帳的「我／對方」會一併更新。')
    } catch (error) {
      setNameError(`儲存失敗：${error instanceof Error ? error.message : '未知錯誤'}`)
    } finally {
      setNameBusy(false)
    }
  }

  const refreshLockState = useCallback(async () => {
    const config = await readLockConfig()
    setLockEnabled(config.enabled)
    setHasPin(config.hasPin)
  }, [])

  function closePinForm() {
    setPinFormOpen(false)
    setPinValue('')
    setPinConfirm('')
    setPinError(null)
  }

  async function handleToggleLock(nextEnabled: boolean) {
    setMessage(null)
    setPinError(null)

    if (nextEnabled) {
      if (!hasPin) {
        // 開啟應用鎖一定要有 PIN（生物辨識只是加速，PIN 才是 fallback）。
        setPinFormOpen(true)
        return
      }
      setBusy(true)
      await persistLockEnabled(true)
      await refreshLockState()
      setBusy(false)
      setMessage('應用鎖已開啟，下次進入 app 或從背景回來時會需要解鎖。')
      return
    }

    setBusy(true)
    await persistLockEnabled(false)
    await clearPin()
    await refreshLockState()
    closePinForm()
    setBusy(false)
    setMessage('應用鎖已關閉，PIN 也已清除。')
  }

  async function handleSavePin() {
    const candidate = pinValue.trim()
    const confirmation = pinConfirm.trim()

    if (!isValidPin(candidate)) {
      setPinError(`PIN 需為 ${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} 位數字。`)
      return
    }
    if (candidate !== confirmation) {
      setPinError('兩次輸入的 PIN 不一致。')
      return
    }

    setBusy(true)
    await setPin(candidate)
    await persistLockEnabled(true)
    await refreshLockState()
    setBusy(false)
    closePinForm()
    setMessage('應用鎖已開啟，下次進入 app 或從背景回來時會需要解鎖。')
  }

  async function handleSignOut() {
    setBusy(true)
    try {
      await signOut()
    } catch {
      // 即使登出請求失敗，也把使用者帶回登入頁，避免卡在設定頁。
    } finally {
      setBusy(false)
    }
    router.replace('/login')
  }

  const coupleIdPreview = coupleId ? `${coupleId.slice(0, 8)}…` : '尚未配對'

  return (
    <Screen scroll>
      <View style={styles.header}>
        <Text style={styles.title}>設定</Text>
        <Text style={styles.description}>帳號、名稱、配對、應用鎖與登出。</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>帳號</Text>
        <View style={styles.card}>
          <InfoRow label="登入信箱" value={email ?? '—'} />
          <View style={styles.divider} />
          <InfoRow label="配對 ID（前 8 碼）" value={coupleIdPreview} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>個人資料</Text>
        <View style={styles.card}>
          <TextField
            label="我的名稱"
            value={nameDraft}
            onChangeText={(next) => {
              setNameTouched(true)
              setNameDraft(next)
            }}
            placeholder="例如：Michael"
            maxLength={DISPLAY_NAME_MAX_LENGTH + 4}
            hint={`會取代「我」，顯示在日曆、待辦、共同支出與旅行結算；最多 ${DISPLAY_NAME_MAX_LENGTH} 字。`}
            error={nameError}
            testID="my-display-name"
          />
          <Button
            label="儲存名稱"
            onPress={() => {
              void handleSaveName()
            }}
            loading={nameBusy}
            disabled={nameBusy}
            testID="save-display-name"
          />
          {nameMessage ? <Text style={styles.notice}>{nameMessage}</Text> : null}

          <View style={styles.divider} />
          <InfoRow label="另一半名稱" value={people.partnerName} />
          <Text style={styles.hint}>
            由對方在他們的裝置設定；未設定時顯示「對方」。兩人都能看到彼此的名稱。
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>配對</Text>
        <View style={styles.card}>
          {inviteCode ? (
            <View style={styles.inviteBlock}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>邀請碼</Text>
                <Text
                  style={styles.inviteCode}
                  selectable={inviteVisible}
                  accessibilityLabel={inviteVisible ? `邀請碼 ${inviteCode}` : '邀請碼已隱藏'}
                >
                  {inviteVisible ? inviteCode : '••••••'}
                </Text>
              </View>
              <Text style={styles.hint}>
                對方在「加入配對」輸入這組碼即可。上限兩人，加入後這個碼就沒有作用。
                邀請碼不會過期，也不會自動更換。
              </Text>
              <Button
                label={inviteVisible ? '隱藏邀請碼' : '顯示邀請碼'}
                variant="secondary"
                onPress={() => setInviteVisible((current) => !current)}
              />
              <Button
                label="分享邀請碼"
                variant="ghost"
                onPress={() => {
                  void Share.share({ message: `LoveHouse 邀請碼：${inviteCode}` })
                }}
              />
            </View>
          ) : (
            <Text style={styles.hint}>
              尚未讀到邀請碼。若已經配對，請確認網路後重新進入這一頁；若還沒配對，請回上一頁建立配對。
            </Text>
          )}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>應用鎖</Text>
        <View style={styles.card}>
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.rowLabel}>應用鎖</Text>
              <Text style={styles.hint}>
                開啟後，進入 app 或從背景回來時需要解鎖；PIN 是生物辨識失敗時的 fallback。
              </Text>
            </View>
            <Switch
              value={lockEnabled}
              onValueChange={handleToggleLock}
              disabled={busy}
              trackColor={{ false: colors.border, true: colors.primarySoft }}
              thumbColor={lockEnabled ? colors.primary : colors.surface}
              ios_backgroundColor={colors.border}
            />
          </View>

          <Text style={styles.hint}>
            {biometricAvailable
              ? '此裝置支援生物辨識：解鎖時會優先使用，失敗再用 PIN。'
              : '此裝置沒有可用的生物辨識設定：解鎖時使用 PIN。'}
          </Text>

          {hasPin && !pinFormOpen ? (
            <Button
              label="變更 PIN"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setMessage(null)
                setPinError(null)
                setPinValue('')
                setPinConfirm('')
                setPinFormOpen(true)
              }}
            />
          ) : null}

          {pinFormOpen ? (
            <View style={styles.form}>
              <Text style={styles.rowLabel}>{lockEnabled ? '變更 PIN' : '設定 PIN'}</Text>
              <TextField
                label="新 PIN"
                value={pinValue}
                onChangeText={setPinValue}
                placeholder={`${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} 位數字`}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={PIN_MAX_LENGTH}
                textContentType="none"
              />
              <TextField
                label="再次輸入 PIN"
                value={pinConfirm}
                onChangeText={setPinConfirm}
                placeholder="再輸入一次"
                keyboardType="number-pad"
                secureTextEntry
                maxLength={PIN_MAX_LENGTH}
                textContentType="none"
              />
              {pinError ? <Text style={styles.error}>{pinError}</Text> : null}
              <Button
                label={lockEnabled ? '儲存新 PIN' : '設定 PIN 並開啟'}
                onPress={handleSavePin}
                loading={busy}
                disabled={busy}
              />
              <Button label="取消" variant="ghost" onPress={closePinForm} disabled={busy} />
            </View>
          ) : null}

          {!hasPin && !pinFormOpen ? (
            <Text style={styles.hint}>
              目前尚未設定 PIN。開啟應用鎖時會先要求設定 {PIN_MIN_LENGTH}–{PIN_MAX_LENGTH}{' '}
              位數字 PIN。
            </Text>
          ) : null}
        </View>
      </View>

      {message ? <Text style={styles.notice}>{message}</Text> : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>登出</Text>
        <View style={styles.card}>
          <Text style={styles.hint}>登出後會回到登入頁；這部裝置的應用鎖設定會保留。</Text>
          <Button
            label="登出"
            variant="danger"
            onPress={handleSignOut}
            loading={busy}
            disabled={busy}
          />
        </View>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { gap: spacing.sm, paddingTop: spacing.xxl, paddingBottom: spacing.xl },
  title: { ...text.heading },
  description: { ...text.body, color: colors.textMuted },
  section: { gap: spacing.sm, marginBottom: spacing.xl },
  sectionTitle: { ...text.caption, fontWeight: '700', color: colors.text },
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  infoRow: { gap: spacing.xs },
  infoLabel: { ...text.caption },
  infoValue: { ...text.body, color: colors.text },
  inviteBlock: { gap: spacing.md },
  inviteCode: { ...text.title, letterSpacing: 4, color: colors.text },
  divider: { height: 1, backgroundColor: colors.border },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  switchText: { flex: 1, gap: spacing.xs },
  rowLabel: { ...text.body, fontWeight: '600' },
  hint: { ...text.caption, color: colors.textMuted },
  form: { gap: spacing.md },
  error: { ...text.caption, color: colors.danger },
  notice: { ...text.caption, color: colors.success, marginBottom: spacing.md },
})
