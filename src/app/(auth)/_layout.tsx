import { Stack } from 'expo-router'

/** 登入與配對流程的外框；同樣不使用原生 header。 */
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />
}
