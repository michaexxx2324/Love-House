/**
 * 顯示名稱（2026-12-04 使用者要求）。
 *
 * 需求：兩人可以各自輸入自己的名稱（例：Michael、Vivian），
 * 名稱會用在日曆篩選、待辦指派、共同支出與旅行結算等地方；
 * 未設定時退回「我／對方（自己／對方）」。
 *
 * 這是純函式模組：驗證與 fallback 規則放這裡，資料存取在
 * data/repos/profiles.ts，載入 hook 在 ui/hooks/usePeopleNames.ts。
 */

export const DISPLAY_NAME_MAX_LENGTH = 20

export type DisplayNameResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: string }

/** 去掉前後空白；不做其他改寫（保留使用者輸入的樣貌）。 */
export function normalizeDisplayName(raw: string): string {
  return raw.trim()
}

/** 名稱不可空白、上限 20 字（與 0011 的 check 約束一致）。 */
export function validateDisplayName(raw: string): DisplayNameResult {
  const value = normalizeDisplayName(raw)
  if (value.length === 0) {
    return { ok: false, error: '名稱不可空白' }
  }
  if (value.length > DISPLAY_NAME_MAX_LENGTH) {
    return { ok: false, error: `名稱不可超過 ${DISPLAY_NAME_MAX_LENGTH} 字` }
  }
  return { ok: true, value }
}

/**
 * 顯示用名稱：有自訂名稱用自訂，否則用 fallback。
 * 名稱可能在載入前是 null，或在極端情況下是空白字串；兩種都回 fallback。
 */
export function personLabel(
  name: string | null | undefined,
  fallback: string,
): string {
  const trimmed = name?.trim()
  if (trimmed === undefined || trimmed.length === 0) return fallback
  return trimmed
}
