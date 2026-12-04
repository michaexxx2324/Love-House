import * as LocalAuthentication from 'expo-local-authentication'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { AppState, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '../../ui/components/Button'
import { Loading } from '../../ui/components/Loading'
import { TextField } from '../../ui/components/TextField'
import { colors } from '../../ui/tokens/colors'
import { radius, spacing } from '../../ui/tokens/spacing'
import { text } from '../../ui/tokens/typography'

import {
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  isValidPin,
  readLockConfig,
  subscribeLockConfig,
  verifyPin,
} from './lockStorage'
import type { LockConfig } from './lockStorage'

/**
 * 應用鎖（PROJECT.md §6.8）。
 *
 * - 未啟用（或設定損壞、沒有 PIN）時直接顯示 children，不把人鎖在門外。
 * - 已啟用且設好 PIN 時，進入 app 或 AppState 進入 inactive／background
 *   就顯示全屏鎖定層，可用生物辨識或 PIN 解鎖。
 * - 鎖定層是不透明的全屏覆蓋，切到任務切換器時預覽不會露出內容。
 * - 生物辨識只是加速；PIN 永遠是可用的 fallback。
 */

/** 裝置是否真的能用生物辨識（有硬體且已註冊）。任何失敗回 false。 */
export async function isBiometricUnlockAvailable(): Promise<boolean> {
  try {
    const [hasHardware, isEnrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ])
    return hasHardware && isEnrolled
  } catch {
    return false
  }
}

export function LockGate({ children }: PropsWithChildren) {
  const [config, setConfig] = useState<LockConfig | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [appState, setAppState] = useState(AppState.currentState)

  const configRef = useRef<LockConfig | null>(null)
  const autoPromptedRef = useRef(false)
  const authInProgressRef = useRef(false)

  const applyConfig = useCallback((nextConfig: LockConfig) => {
    configRef.current = nextConfig
    setConfig(nextConfig)
  }, [])

  // 初始讀取設定，並訂閱設定變更（在設定頁開啟／關閉應用鎖時會即時收到）。
  useEffect(() => {
    let cancelled = false

    void (async () => {
      const [storedConfig, biometric] = await Promise.all([
        readLockConfig(),
        isBiometricUnlockAvailable(),
      ])
      if (cancelled) return
      applyConfig(storedConfig)
      setBiometricAvailable(biometric)
      // 只有「已啟用且真的有 PIN」才上鎖；否則視為未鎖，避免鎖死。
      setUnlocked(!(storedConfig.enabled && storedConfig.hasPin))
    })()

    const unsubscribe = subscribeLockConfig((nextConfig) => {
      applyConfig(nextConfig)
      // 關閉應用鎖（或 PIN 被清掉）時立即解除鎖定。
      // 開啟應用鎖時不立刻上鎖，避免使用者在設定頁突然被鎖在門外；
      // 下一次切到背景或重開 app 才會生效。
      if (!nextConfig.enabled || !nextConfig.hasPin) {
        setUnlocked(true)
      }
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [applyConfig])

  // 記錄最新的 AppState，讓「自動跳出生物辨識」只在回到前景時嘗試。
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState)

      // iOS 在進任務切換器前會先送 inactive，此時先上鎖才能遮住預覽畫面；
      // Android 只有 background。兩者都視為「離開 app」。
      if (nextState === 'inactive' || nextState === 'background') {
        const current = configRef.current
        if (!current || !current.enabled || !current.hasPin) {
          return
        }
        setUnlocked(false)
        setPin('')
        setError(null)
        // 下一次回到前景時可以再自動嘗試一次生物辨識。
        // 但生物辨識提示本身會讓 iOS 進入 inactive；那時不要重置，
        // 否則使用者一取消就會被自動重新跳出提示，形成迴圈。
        if (!authInProgressRef.current) {
          autoPromptedRef.current = false
        }
      }
    })

    return () => {
      subscription.remove()
    }
  }, [])

  const attemptBiometricUnlock = useCallback(async () => {
    setBusy(true)
    setError(null)
    authInProgressRef.current = true
    try {
      // disableDeviceFallback：不要讓 iOS 用「裝置密碼」代打，
      // 統一把 fallback 收斂到本 app 自己的 PIN。
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: '解鎖 LoveHouse',
        cancelLabel: '取消',
        disableDeviceFallback: true,
      })

      if (result.success) {
        setUnlocked(true)
        setPin('')
        setError(null)
        return
      }

      switch (result.error) {
        case 'user_cancel':
        case 'system_cancel':
        case 'app_cancel':
          // 使用者自己取消，不顯示錯誤。
          break
        case 'lockout':
          setError('生物辨識暫時無法使用，請改用 PIN 解鎖。')
          break
        case 'not_available':
        case 'not_enrolled':
          setBiometricAvailable(false)
          setError('此裝置無法使用生物辨識，請改用 PIN 解鎖。')
          break
        default:
          setError('生物辨識失敗，請改用 PIN 解鎖。')
          break
      }
    } catch {
      setError('無法啟動生物辨識，請改用 PIN 解鎖。')
    } finally {
      authInProgressRef.current = false
      setBusy(false)
    }
  }, [])

  // 鎖定狀態下、回到前景時自動嘗試一次生物辨識（每次上鎖只自動嘗試一次）。
  useEffect(() => {
    if (unlocked || !biometricAvailable || appState !== 'active' || autoPromptedRef.current) {
      return
    }
    autoPromptedRef.current = true
    void attemptBiometricUnlock()
  }, [unlocked, biometricAvailable, appState, attemptBiometricUnlock])

  const handlePinUnlock = useCallback(async () => {
    const candidate = pin.trim()
    if (!isValidPin(candidate)) {
      setError(`請輸入 ${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} 位數字。`)
      return
    }
    setBusy(true)
    setError(null)
    const isCorrect = await verifyPin(candidate)
    setBusy(false)
    if (isCorrect) {
      setUnlocked(true)
      setPin('')
      setError(null)
      return
    }
    setPin('')
    setError('PIN 錯誤，請再試一次。')
  }, [pin])

  if (config === null) {
    return <Loading label="正在檢查應用鎖…" />
  }

  const locked = !unlocked

  return (
    <View style={styles.container}>
      <View
        style={styles.container}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>

      {locked ? (
        <View style={styles.lockOverlay}>
          <SafeAreaView style={styles.lockSafe} edges={['top', 'bottom']}>
            <View style={styles.lockCard}>
              <Text style={styles.lockTitle}>LoveHouse 已上鎖</Text>
              <Text style={styles.lockDescription}>
                請使用生物辨識或 PIN 解鎖，資料只在這部裝置上解鎖。
              </Text>

              {biometricAvailable ? (
                <Button
                  label="使用生物辨識解鎖"
                  onPress={attemptBiometricUnlock}
                  loading={busy}
                  disabled={busy}
                />
              ) : null}

              <View style={styles.pinSection}>
                <TextField
                  label="PIN"
                  value={pin}
                  onChangeText={setPin}
                  placeholder={`${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} 位數字`}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={PIN_MAX_LENGTH}
                  textContentType="none"
                />
                <Button
                  label="用 PIN 解鎖"
                  variant={biometricAvailable ? 'secondary' : 'primary'}
                  onPress={handlePinUnlock}
                  loading={busy}
                  disabled={busy}
                />
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}
            </View>
          </SafeAreaView>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  lockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.background,
  },
  lockSafe: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  lockCard: {
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  lockTitle: { ...text.heading },
  lockDescription: { ...text.body, color: colors.textMuted },
  pinSection: { gap: spacing.md },
  error: { ...text.caption, color: colors.danger },
})
