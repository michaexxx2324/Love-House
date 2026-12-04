import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'

import { colors } from '../tokens/colors'
import { spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'

/** 載入中的全屏狀態，避免畫面一閃而過的空 Content。 */
export function Loading({ label }: { readonly label?: string }) {
  return (
    <View style={styles.container}>
      <ActivityIndicator color={colors.primary} />
      {label ? <Text style={styles.label}>{label}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  label: { ...text.caption },
})
