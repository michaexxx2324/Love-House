import * as SecureStore from 'expo-secure-store'

/**
 * 應用鎖設定的本機儲存（PROJECT.md §6.8）。
 *
 * - 只存在本機的 SecureStore（iOS Keychain／Android Keystore），不上傳雲端。
 * - 任何 SecureStore 失敗都回「安全預設」，不可讓 app 崩潰。
 * - PIN 只存在這一部裝置；忘記 PIN 無法從雲端還原。
 */

export interface LockConfig {
  readonly enabled: boolean
  readonly hasPin: boolean
}

/** PIN 長度限制（PROJECT.md 未指定，採 4–6 位數字）。 */
export const PIN_MIN_LENGTH = 4
export const PIN_MAX_LENGTH = 6

const ENABLED_KEY = 'lovehouse.lock.enabled'
const PIN_KEY = 'lovehouse.lock.pin'
const PIN_PATTERN = /^[0-9]{4,6}$/

/** 讀不到設定時採用的安全預設：不鎖、沒有 PIN。 */
const SAFE_DEFAULT: LockConfig = { enabled: false, hasPin: false }

type LockConfigListener = (config: LockConfig) => void

const listeners = new Set<LockConfigListener>()

/** PIN 是否合法：4–6 位數字。 */
export function isValidPin(pin: string): boolean {
  return PIN_PATTERN.test(pin)
}

/**
 * 讀取應用鎖設定。任何失敗（SecureStore 不可用、平台不支援）都回安全預設，
 * 讓 app 至少能開啟；不會把使用者鎖在門外。
 */
export async function readLockConfig(): Promise<LockConfig> {
  try {
    const [enabledValue, pinValue] = await Promise.all([
      SecureStore.getItemAsync(ENABLED_KEY),
      SecureStore.getItemAsync(PIN_KEY),
    ])

    return {
      enabled: enabledValue === '1',
      // 損壞或不合法的 PIN 一律視為「沒有 PIN」，寧可不鎖也不要鎖死。
      hasPin: pinValue !== null && isValidPin(pinValue),
    }
  } catch {
    return SAFE_DEFAULT
  }
}

/** 開啟／關閉應用鎖。儲存失敗時維持舊值，不讓 app 崩潰。 */
export async function setLockEnabled(enabled: boolean): Promise<void> {
  try {
    if (enabled) {
      await SecureStore.setItemAsync(ENABLED_KEY, '1')
    } else {
      await SecureStore.deleteItemAsync(ENABLED_KEY)
    }
  } catch {
    // 忽略：下次讀取會回到安全預設。
  }
  await notifyListeners()
}

/** 設定 PIN。不合法的 PIN 直接忽略（呼叫端應先用 isValidPin 驗證並提示）。 */
export async function setPin(pin: string): Promise<void> {
  if (!isValidPin(pin)) {
    return
  }
  try {
    await SecureStore.setItemAsync(PIN_KEY, pin)
  } catch {
    // 忽略：寫入失敗時維持原本的 PIN（或沒有 PIN）。
  }
  await notifyListeners()
}

/** 清除 PIN（關閉應用鎖時一併清除，避免留下沒用的敏感資料）。 */
export async function clearPin(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(PIN_KEY)
  } catch {
    // 忽略：刪除失敗不影響 app 運作。
  }
  await notifyListeners()
}

/** 比對輸入的 PIN 是否正確。任何失敗一律回 false。 */
export async function verifyPin(pin: string): Promise<boolean> {
  if (!isValidPin(pin)) {
    return false
  }
  try {
    const storedPin = await SecureStore.getItemAsync(PIN_KEY)
    return storedPin === pin
  } catch {
    return false
  }
}

/**
 * 訂閱設定變更（例如在設定頁開啟應用鎖後，立即讓 LockGate 知道）。
 * 回傳取消訂閱的函式。
 */
export function subscribeLockConfig(listener: LockConfigListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function notifyListeners(): Promise<void> {
  const config = await readLockConfig()
  for (const listener of listeners) {
    try {
      listener(config)
    } catch {
      // 單一 listener 出錯不影響其他 listener，也不讓 app 崩潰。
    }
  }
}
