import { StyleSheet, Text, View } from 'react-native'

import { Button } from '../../../../ui/components/Button'
import { colors } from '../../../../ui/tokens/colors'
import { radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'

/**
 * 空狀態（PROJECT.md §4.2.2）。
 *
 * 規則：空狀態一定要說明「為什麼是空的」與「下一步可以做什麼」，
 * 而不是只丟一句「沒有資料」。
 */

interface EmptyStateProps {
  readonly title: string
  readonly body?: string
  readonly actionLabel?: string
  readonly onAction?: () => void
  readonly compact?: boolean
}

export function EmptyState({ title, body, actionLabel, onAction, compact = false }: EmptyStateProps) {
  return (
    <View style={[styles.wrapper, compact ? styles.compact : null]}>
      <Text style={styles.title}>{title}</Text>
      {body === undefined ? null : <Text style={styles.body}>{body}</Text>}
      {actionLabel !== undefined && onAction !== undefined ? (
        <Button label={actionLabel} variant="secondary" onPress={onAction} style={styles.action} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  compact: { paddingVertical: spacing.md },
  title: { ...text.bodyLarge, fontWeight: '600', textAlign: 'center' },
  body: { ...text.caption, textAlign: 'center' },
  action: { alignSelf: 'stretch', marginTop: spacing.xs },
})
