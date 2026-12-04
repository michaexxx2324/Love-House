import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { ViewStyle } from 'react-native'

import { colors } from '../../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'

/**
 * 月度頁的分區卡片：標題（可帶右側動作）＋內容。
 *
 * 只有一個目的：讓「摘要、共同支出、錢包、交易、存錢目標」用同一套外觀，
 * 避免每個區塊各寫一份 border / padding。
 */

export interface SectionAction {
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
}

interface SectionCardProps {
  readonly title: string
  readonly subtitle?: string
  readonly action?: SectionAction
  readonly children: ReactNode
  readonly style?: ViewStyle
}

export function SectionCard({ title, subtitle, action, children, style }: SectionCardProps) {
  return (
    <View style={[styles.wrapper, style]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{title}</Text>
          {subtitle === undefined ? null : <Text style={styles.subtitle}>{subtitle}</Text>}
        </View>
        {action === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityState={{ disabled: action.disabled ?? false }}
            disabled={action.disabled ?? false}
            hitSlop={hitSlop}
            onPress={action.onPress}
            style={styles.action}
          >
            <Text style={[styles.actionLabel, action.disabled === true ? styles.actionDisabled : null]}>
              {action.label}
            </Text>
          </Pressable>
        )}
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  headerText: { flex: 1, gap: spacing.xs },
  title: { ...text.title, fontSize: 17, lineHeight: 24 },
  subtitle: { ...text.caption },
  action: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  actionLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  actionDisabled: { color: colors.textMuted },
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
})
