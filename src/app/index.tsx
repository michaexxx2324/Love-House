import { Redirect } from 'expo-router'

import { useAuth } from '../features/auth/AuthProvider'
import { Loading } from '../ui/components/Loading'

/**
 * 進入點：依認證狀態把使用者導到正確的地方（PROJECT.md §4.2.7）。
 *
 * loading → 載入中；signedOut → 登入；unpaired → 配對；ready → 本地分頁。
 */
export default function IndexScreen() {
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
  return <Redirect href="/local" />
}
