import { Tabs } from 'expo-router'

import { colors } from '../../../ui/tokens/colors'
import { fontSize } from '../../../ui/tokens/typography'

/**
 * 5 個分頁（PROJECT.md §4.2.7）：
 * [本地] [旅行] [日曆] [生活] [設定]
 *
 * M0 只做導覽骨架；各分頁內容分別在 M1–M4 實作。
 */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
        },
        tabBarLabelStyle: { fontSize: fontSize.caption, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="local" options={{ title: '本地' }} />
      <Tabs.Screen name="trip" options={{ title: '旅行' }} />
      <Tabs.Screen name="calendar" options={{ title: '日曆' }} />
      <Tabs.Screen name="life" options={{ title: '生活' }} />
      <Tabs.Screen name="settings" options={{ title: '設定' }} />
    </Tabs>
  )
}
