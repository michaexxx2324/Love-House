import { PropsWithChildren } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { colors } from '../tokens/colors'
import { spacing } from '../tokens/spacing'

interface ScreenProps {
  /** 內容是否可捲動（長表單用 true） */
  readonly scroll?: boolean
  readonly style?: ViewStyle
  readonly testID?: string
}

/** 統一的頁面容器：安全區、背景色、水平留白。 */
export function Screen({ children, scroll = false, style, testID }: PropsWithChildren<ScreenProps>) {
  const content = <View style={[styles.content, style]}>{children}</View>

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID={testID}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, paddingHorizontal: spacing.lg },
  scrollContent: { flexGrow: 1, paddingBottom: spacing.xl },
})
