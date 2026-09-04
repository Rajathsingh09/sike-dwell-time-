// SIKE — app-wide state: api, session, settings, zones, live data, clock.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getApi, type Api, type AuthState } from './api'
import type { Profile, Settings, Zone } from './types'

interface Session {
  auth: AuthState
  profile: Profile | null
  loading: boolean
  refresh: () => Promise<void>
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

interface Store {
  api: Api
  session: Session
  settings: Settings | null
  zones: Zone[]
  reloadSettings: () => Promise<void>
}

const StoreCtx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [api, setApi] = useState<Api | null>(null)
  const [auth, setAuth] = useState<AuthState>({ userId: null, email: null, error: null })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [zones, setZones] = useState<Zone[]>([])
  const [fatal, setFatal] = useState<string | null>(null)

  useEffect(() => { getApi().then(setApi).catch(e => setFatal(String(e.message ?? e))) }, [])

  const refresh = useCallback(async () => {
    if (!api) return
    const a = await api.getAuth()
    setAuth(prev => ({ ...a, error: a.error ?? prev.error }))
    if (a.userId) {
      const p = await api.getProfile()
      if (!p) {
        // signed in at Google but no profile row: the gate refused this account
        await api.signOut()
        setAuth({ userId: null, email: null, error: 'Use your Foundation Google account (@paramfoundation.org or @paraminnovation.org).' })
        setProfile(null)
      } else {
        setProfile(p)
        const [s, z] = await Promise.all([api.getSettings(), api.getZones()])
        setSettings(s); setZones(z)
      }
    } else {
      setProfile(null)
    }
    setLoading(false)
  }, [api])

  useEffect(() => {
    if (!api) return
    refresh()
    return api.onAuthChange(() => { refresh() })
  }, [api, refresh])

  const reloadSettings = useCallback(async () => { if (api) setSettings(await api.getSettings()) }, [api])

  const value = useMemo<Store | null>(() => api ? ({
    api,
    session: {
      auth, profile, loading, refresh,
      signIn: async () => { setAuth(a => ({ ...a, error: null })); await api.signInWithGoogle() },
      signOut: async () => { await api.signOut(); setProfile(null); setAuth({ userId: null, email: null, error: null }) }
    },
    settings, zones, reloadSettings
  }) : null, [api, auth, profile, loading, refresh, settings, zones, reloadSettings])

  if (fatal) return <div className="fatal"><h1>SIKE</h1><p>{fatal}</p></div>
  if (!value) return <div className="splash"><div className="wordmark">SIKE</div></div>
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}

export function useStore(): Store {
  const s = useContext(StoreCtx)
  if (!s) throw new Error('StoreProvider missing')
  return s
}
export const useApi = () => useStore().api
export const useSession = () => useStore().session
export const useSettings = () => useStore().settings
export const useZones = () => useStore().zones

/** A ticking clock (1 s) for live timers. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

/**
 * Fetch once, then again whenever the given tables change (Realtime), the tab regains focus,
 * or every `pollMs` as a fallback. Returns [data, reload, loading].
 */
export function useLive<T>(tables: string[], fetcher: () => Promise<T>, deps: unknown[] = [], pollMs = 30000): [T | null, () => void, boolean, string | null] {
  const api = useApi()
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const alive = useRef(true)

  const reload = useCallback(() => {
    fetcherRef.current().then(d => { if (alive.current) { setData(d); setError(null); setLoading(false) } })
      .catch(e => { if (alive.current) { setError(String(e.message ?? e)); setLoading(false) } })
  }, [])

  useEffect(() => {
    alive.current = true
    setLoading(true)
    reload()
    const unsub = api.subscribe(tables, reload)
    const onVis = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('online', reload)
    const id = pollMs > 0 ? setInterval(reload, pollMs) : undefined
    return () => {
      alive.current = false
      unsub(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', reload)
      if (id) clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, reload, tables.join(','), ...deps])

  return [data, reload, loading, error]
}
