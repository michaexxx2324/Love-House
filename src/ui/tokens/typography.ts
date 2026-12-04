import type { TextStyle } from 'react-native'

import { colors } from './colors'

/**
 * 字級 token。數字本身以「點」為單位，跟隨系統字級設定（RN 預設 allowFontScaling）。
 */

export const fontSize = {
  caption: 12,
  body: 15,
  bodyLarge: 17,
  title: 20,
  heading: 26,
  display: 34,
} as const

export const lineHeight = {
  caption: 16,
  body: 22,
  bodyLarge: 24,
  title: 28,
  heading: 34,
  display: 42,
} as const

export const text = {
  caption: {
    fontSize: fontSize.caption,
    lineHeight: lineHeight.caption,
    color: colors.textMuted,
  },
  body: {
    fontSize: fontSize.body,
    lineHeight: lineHeight.body,
    color: colors.text,
  },
  bodyLarge: {
    fontSize: fontSize.bodyLarge,
    lineHeight: lineHeight.bodyLarge,
    color: colors.text,
  },
  title: {
    fontSize: fontSize.title,
    lineHeight: lineHeight.title,
    color: colors.text,
    fontWeight: '600',
  },
  heading: {
    fontSize: fontSize.heading,
    lineHeight: lineHeight.heading,
    color: colors.text,
    fontWeight: '700',
  },
  display: {
    fontSize: fontSize.display,
    lineHeight: lineHeight.display,
    color: colors.text,
    fontWeight: '700',
  },
} satisfies Record<string, TextStyle>
