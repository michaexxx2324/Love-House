import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { AuthProvider } from '../features/auth/AuthProvider'

/**
 * 根布局：安全區、認證狀態機、狀態列與導覽外框。
 * 全部頁面都不使用原生 header，由各頁自己安排標題（PROJECT.md §4.2.7）。
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }} />
      </AuthProvider>
    </SafeAreaProvider>
  )
}
