/**
 * 顏色 token — 不得在元件裡寫死色值（PROJECT.md §8 架構紀律）。
 * 目前只有淺色主題（app.json userInterfaceStyle = light）。
 */

export const colors = {
  background: '#F7F7F8',
  surface: '#FFFFFF',
  surfaceMuted: '#F0F0F2',
  border: '#E3E3E6',

  text: '#17171A',
  textMuted: '#6B6B73',
  textInverse: '#FFFFFF',

  primary: '#C2415A',
  primaryPressed: '#A9374D',
  primarySoft: '#FBEAEE',

  success: '#1F7A4D',
  warning: '#9A6B00',
  danger: '#B3261E',
  dangerSoft: '#FDECEA',

  overlay: 'rgba(0,0,0,0.45)',
} as const

export type ColorToken = keyof typeof colors
