import { Pressable, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'

/**
 * 錯誤橫幅（PROJECT.md §8：UI 不吞錯）。
 *
 * 用在「已有資料、但這次重新整理失敗」的情況：保留畫面、在上方說明原因，
 * 並給一個明確的重試入口，而不是靜默停在舊資料。
 */

interface StatusBannerProps {
  readonly message: string
  readonly onRetry?: () => void
  readonly retryLabel?: string
}

export function StatusBanner({ message, onRetry, retryLabel = '重試' }: StatusBannerProps) {
  return (
    <View style={styles.banner}>
      <Text style={styles.message}>{message}</Text>
      {onRetry === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          hitSlop={hitSlop}
          onPress={onRetry}
        >
          <Text style={styles.action}>{retryLabel}</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  message: { ...text.caption, color: colors.danger, flex: 1 },
  action: { ...text.caption, color: colors.danger, fontWeight: '700' },
})
