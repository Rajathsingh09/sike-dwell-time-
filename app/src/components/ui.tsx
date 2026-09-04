// SIKE — small shared components

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router'
import { fmtDuration, secondsBetween } from '../lib/time'
import { useNow } from '../lib/store'
import { useTaps } from '../lib/taps'

export function TabBar({ pending }: { pending?: number }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <NavLink to="/roster">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
        Roster
      </NavLink>
      <NavLink to="/zone">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M10 2h4" /></svg>
        My zone{pending ? <span className="badge" aria-label={`${pending} taps waiting to send`}>{pending}</span> : null}
      </NavLink>
      <NavLink to="/dashboard">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
        Dashboard
      </NavLink>
    </nav>
  )
}

export function Sheet({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="sheet-back" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="row"><h2>{title}</h2>{sub && <span className="muted small">{sub}</span>}</div>
        {children}
      </div>
    </div>
  )
}

export function Stepper({ value, onChange, min = 1, max = 200, autoFocus }: { value: number; onChange: (n: number) => void; min?: number; max?: number; autoFocus?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  return (
    <div className="stepper">
      <button type="button" aria-label="Fewer" onClick={() => onChange(clamp(value - 1))}>−</button>
      <input ref={ref} inputMode="numeric" pattern="[0-9]*" value={value} autoFocus={autoFocus} aria-label="Head-count"
        onFocus={e => e.target.select()}
        onChange={e => { const n = parseInt(e.target.value.replace(/\D/g, ''), 10); if (!isNaN(n)) onChange(clamp(n)) }} />
      <button type="button" aria-label="More" onClick={() => onChange(clamp(value + 1))}>+</button>
    </div>
  )
}

/** Live clock since `since` (ISO). */
export function Timer({ since, className = 'timer' }: { since: string; className?: string }) {
  const now = useNow()
  return <div className={className} aria-live="off">{fmtDuration(secondsBetween(since, now))}</div>
}

export function LiveSeconds({ since }: { since: string }) {
  const now = useNow()
  return <span className="mono">{fmtDuration(secondsBetween(since, now))}</span>
}

export function Avatar({ name, url, size }: { name: string | null; url?: string | null; size?: number }) {
  const initials = (name ?? '?').split(/\s+/).map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()
  const style = size ? { width: size, height: size, fontSize: Math.round(size * 0.42) } : undefined
  return <span className="avatar" style={style} aria-hidden="true">{url ? <img src={url} alt="" /> : initials}</span>
}

/** Undo bar + error + sync notices, rendered once at the app level. */
export function Toasts() {
  const { lastTap, undoSecondsLeft, undo, error, clearError, syncNote, pending, notice } = useTaps()
  const [busy, setBusy] = useState(false)
  return (
    <div className="toasts" aria-live="polite">
      {error && <div className="toast error" role="alert"><span>{error}</span><button className="btn sm" onClick={clearError}>OK</button></div>}
      {notice && <div className="toast notice"><span>{notice}</span></div>}
      {pending > 0 && syncNote && <div className="toast notice"><span>{pending} tap{pending > 1 ? 's' : ''} waiting · {syncNote}</span></div>}
      {lastTap && undoSecondsLeft > 0 && (
        <div className="toast">
          <span>{lastTap.label}</span>
          <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); try { await undo() } finally { setBusy(false) } }}>
            UNDO · {undoSecondsLeft}s
          </button>
        </div>
      )}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
