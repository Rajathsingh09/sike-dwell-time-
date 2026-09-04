// SIKE — the tap pipeline the screens use: builds the Tap, sends via the outbox, keeps the Undo window.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Outbox } from './outbox'
import { useApi, useSettings } from './store'
import { isoNow, uuid } from './time'
import type { Tap, TapAction, TapResult } from './types'

export interface LastTap { tap: Tap; result: TapResult; at: number; label: string }

interface TapCtx {
  /** Send a tap. Resolves to the result, or null if parked offline. Throws RuleError when refused. */
  tap: (action: TapAction, fields: Omit<Tap, 'tap_id' | 'action' | 'client_ts'>, label: string) => Promise<TapResult | null>
  undo: () => Promise<void>
  lastTap: LastTap | null
  undoSecondsLeft: number
  pending: number
  syncNote: string | null
  error: string | null
  clearError: () => void
  notice: string | null
}

const Ctx = createContext<TapCtx | null>(null)

export function TapProvider({ children }: { children: ReactNode }) {
  const api = useApi()
  const settings = useSettings()
  const undoWindow = settings?.undo_seconds ?? 60
  const [lastTap, setLastTap] = useState<LastTap | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(0)
  const [syncNote, setSyncNote] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const outboxRef = useRef<Outbox | null>(null)

  useEffect(() => {
    const ob = new Outbox(api,
      (_tap, message) => setError(message),
      () => { /* applied later (was parked): screens refetch via Realtime */ })
    outboxRef.current = ob
    const unsub = ob.subscribe(s => { setPending(s.pending); setSyncNote(s.pending ? s.lastError : null) })
    return () => { unsub(); ob.dispose() }
  }, [api])

  // 1 s tick while an Undo window is open
  useEffect(() => {
    if (!lastTap) return
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [lastTap])
  useEffect(() => { if (notice) { const id = setTimeout(() => setNotice(null), 3500); return () => clearTimeout(id) } }, [notice])

  const undoSecondsLeft = lastTap ? Math.max(0, Math.ceil(undoWindow - (Date.now() - lastTap.at) / 1000)) : 0
  void tick
  useEffect(() => { if (lastTap && undoSecondsLeft === 0) setLastTap(null) }, [lastTap, undoSecondsLeft])

  const tap = useCallback<TapCtx['tap']>(async (action, fields, label) => {
    const t: Tap = { tap_id: uuid(), action, client_ts: isoNow(), ...fields }
    setError(null)
    const result = await outboxRef.current!.send(t)
    if (result) {
      if (action !== 'undo') setLastTap({ tap: t, result, at: Date.now(), label })
      else setLastTap(null)
      if (result.skew) setNotice('Phone clock differs from the server; server time was used.')
    } else {
      setNotice('Saved on this phone — will send when the network is back.')
    }
    return result
  }, [])

  const undo = useCallback(async () => {
    if (!lastTap) return
    const target: Partial<Tap> = {}
    if (lastTap.tap.batch_id || lastTap.result.batch_id) target.batch_id = (lastTap.result.batch_id as string) ?? lastTap.tap.batch_id
    if (lastTap.tap.demo_id || lastTap.result.demo_id) target.demo_id = (lastTap.result.demo_id as string) ?? lastTap.tap.demo_id
    if (lastTap.tap.zone_id != null) target.zone_id = lastTap.tap.zone_id
    try {
      await tap('undo', target, 'Undo')
      setNotice(`Undone: ${lastTap.label}`)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [lastTap, tap])

  const value = useMemo<TapCtx>(() => ({
    tap, undo, lastTap, undoSecondsLeft, pending, syncNote, error, clearError: () => setError(null), notice
  }), [tap, undo, lastTap, undoSecondsLeft, pending, syncNote, error, notice])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTaps(): TapCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('TapProvider missing')
  return c
}
