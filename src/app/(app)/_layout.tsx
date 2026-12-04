import { Redirect, Stack } from 'expo-router'

import { useAuth } from '../../features/auth/AuthProvider'
import { LockGate } from '../../features/lock/LockGate'
import { Loading } from '../../ui/components/Loading'

/**
 * 已登入區的外框（PROJECT.md §4.2.7、§6.8）：
 *
 * 先做認證守衛，通過後整區包在 LockGate 裡。
 * 應用鎖在這裡只包「看得到資料的頁面」，登入／配對頁不需要上鎖。
 */
export default function AppLayout() {
  const { status } = useAuth()

  if (status === 'loading') {
    return <Loading label="正在載入…" />
  }
  if (status === 'signedOut') {
    return <Redirect href="/login" />
  }
  if (status === 'unpaired') {
    return <Redirect href="/pair" />
  }

  return (
    <LockGate>
      <Stack screenOptions={{ headerShown: false }} />
    </LockGate>
  )
}
