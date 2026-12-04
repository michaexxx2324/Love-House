import type { Session } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { PropsWithChildren } from 'react'

import { isSupabaseConfigured, supabase } from '../../data/supabase'

/**
 * 認證狀態機（PROJECT.md §4.2.7、§6.10）
 *
 * loading → 還在讀 session
 * signedOut → 沒有登入
 * unpaired → 已登入，但還沒有配對
 * ready → 已登入且已配對
 */

export type AuthStatus = 'loading' | 'signedOut' | 'unpaired' | 'ready'

interface AuthContextValue {
  readonly status: AuthStatus
  readonly session: Session | null
  readonly coupleId: string | null
  readonly email: string | null
  readonly configured: boolean
  readonly error: string | null
  refreshCouple: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null)
  const [coupleId, setCoupleId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refreshCouple = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setCoupleId(null)
      return
    }
    const { data, error: rpcError } = await supabase.rpc('app_my_couple_id')
    if (rpcError) {
      setError(rpcError.message)
      setCoupleId(null)
      return
    }
    setError(null)
    setCoupleId((data as string | null) ?? null)
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false)
      return
    }

    let cancelled = false

    void (async () => {
      const { data } = await supabase.auth.getSession()
      if (cancelled) return
      setSession(data.session)
      if (data.session) {
        await refreshCouple()
      }
      if (!cancelled) setLoading(false)
    })()

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) setCoupleId(null)
    })

    return () => {
      cancelled = true
      subscription.subscription.unsubscribe()
    }
  }, [refreshCouple])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setSession(null)
    setCoupleId(null)
  }, [])

  const status: AuthStatus = loading
    ? 'loading'
    : !session
      ? 'signedOut'
      : !coupleId
        ? 'unpaired'
        : 'ready'

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      coupleId,
      email: session?.user.email ?? null,
      configured: isSupabaseConfigured,
      error,
      refreshCouple,
      signOut,
    }),
    [status, session, coupleId, error, refreshCouple, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) {
    throw new Error('useAuth must be used inside <AuthProvider>')
  }
  return value
}
