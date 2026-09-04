import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { StoreProvider, useApi, useSession } from './lib/store'
import { TapProvider, useTaps } from './lib/taps'
import { refreshPush } from './lib/push'
import { TabBar, Toasts } from './components/ui'
import SignIn from './screens/SignIn'
import Roster from './screens/Roster'
import MyZone from './screens/MyZone'
import Dashboard from './screens/Dashboard'
import Admin from './screens/Admin'

export default function App() {
  return (
    <StoreProvider>
      <Gate />
    </StoreProvider>
  )
}

function Gate() {
  const { auth, profile, loading } = useSession()
  const api = useApi()
  useEffect(() => { if (profile) refreshPush(api) }, [api, profile])

  if (loading) return <div className="splash"><div className="wordmark">SIKE</div></div>
  if (!auth.userId || !profile) return <SignIn />
  return (
    <TapProvider>
      <Shell />
    </TapProvider>
  )
}

function Shell() {
  const { pending } = useTaps()
  const loc = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])
  return (
    <div className="app">
      <Routes>
        <Route path="/" element={<Navigate to="/zone" replace />} />
        <Route path="/roster" element={<Roster />} />
        <Route path="/zone" element={<MyZone />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/admin/*" element={<Admin />} />
        <Route path="*" element={<Navigate to="/zone" replace />} />
      </Routes>
      <Toasts />
      <TabBar pending={pending} />
    </div>
  )
}
