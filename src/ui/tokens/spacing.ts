/** 間距與圓角 token。所有數值以 4 的倍數為基礎。 */

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 999,
} as const

export const hitSlop = { top: 8, bottom: 8, left: 8, right: 8 } as const
