// S8 Admin day view · S7 Incomplete & settings (FR-06, FR-19, FR-20, FR-23)
import { useMemo, useState } from 'react'
import { Navigate } from 'react-router'
import { useApi, useLive, useNow, useSession, useSettings, useStore, useZones } from '../lib/store'
import { Sheet } from '../components/ui'
import { addDays, addMinutesHM, fmtDayShort, fmtHM, fmtInterval, gridStarts, isoDow, localToDate, serviceDate } from '../lib/time'
import type { BatchMetricsRow, DemoRow, OrphanDeparture, Profile, Settings, SlotRow, UnheldCell } from '../lib/types'

type Tab = 'day' | 'batches' | 'settings'

export default function Admin() {
  const { profile } = useSession()
  const [tab, setTab] = useState<Tab>('day')
  if (profile?.role !== 'admin') return <Navigate to="/dashboard" replace />
  return (
    <main className="screen">
      <div className="screen-head"><h1>Admin</h1><div className="sub">{profile.full_name}</div></div>
      <div className="segment" role="tablist" style={{ marginBottom: 12 }}>
        {(['day', 'batches', 'settings'] as Tab[]).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'day' ? 'Day view' : t === 'batches' ? 'Batches' : 'Settings'}</button>)}
      </div>
      {tab === 'day' && <DayView />}
      {tab === 'batches' && <Batches />}
      {tab === 'settings' && <SettingsView />}
    </main>
  )
}

// --------------------------------------------------------------------------- S8
function DayView() {
  const api = useApi()
  const settings = useSettings()!
  const zones = useZones()
  const now = useNow(30000)
  const today = serviceDate(now)
  const [day, setDay] = useState(today)
  const [slots, reload] = useLive<SlotRow[]>(['slots'], () => api.getSlots(day, day), [day], 30000)
  const [unheld, reloadUnheld] = useLive<UnheldCell[]>(['slots'], () => api.getUnheld(day), [day], 60000)
  const [people] = useLive<Profile[]>(['profiles'], () => api.getProfiles(), [], 0)
  const hours = gridStarts(settings.open_time, settings.close_time, settings.slot_minutes)
  const demoTimes = isoDow(day) >= 6 ? settings.demo_times_weekend : settings.demo_times_weekday
  const [cell, setCell] = useState<{ zoneId: number | null; hm: string } | null>(null)
  const closed = settings.closed_isodows.includes(isoDow(day))

  const daySlots = slots ?? []
  const cellStart = (hm: string) => localToDate(day, hm)
  const cellEnd = (hm: string) => localToDate(day, addMinutesHM(hm, settings.slot_minutes))
  const inCell = (zoneId: number | null, kind: 'zone' | 'demo_host', hm: string) =>
    daySlots.filter(s => s.kind === kind && (kind === 'demo_host' || s.zone_id === zoneId) && ['pending', 'approved'].includes(s.status) && new Date(s.starts_at) < cellEnd(hm) && new Date(s.ends_at) > cellStart(hm))
  const onBreak = (pid: string, hm: string) => daySlots.some(s => s.kind === 'break' && s.profile_id === pid && s.status === 'approved' && new Date(s.starts_at) < cellEnd(hm) && new Date(s.ends_at) > cellStart(hm))
  const pending = daySlots.filter(s => s.status === 'pending')
  const leave = daySlots.filter(s => s.kind === 'leave' && s.status === 'approved')
  const unheldHours = (unheld ?? []).length

  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); reloadUnheld() } catch (e) { alert((e as Error).message) } }

  return (
    <>
      <div className="row">
        <div className="daytabs">
          <button className="btn sm" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
          <span className="mono" style={{ alignSelf: 'center' }}>{fmtDayShort(day)}</span>
          <button className="btn sm" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        </div>
        <button className="btn sm p" onClick={() => setCell({ zoneId: 0, hm: hours[0] })}>+ Add slot</button>
      </div>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(3,1fr)', marginTop: 10 }}>
        <div className="kpi"><div className="v" style={{ color: 'var(--brand)' }}>{pending.length}</div><div className="l">pending</div></div>
        <div className="kpi"><div className="v" style={{ color: unheldHours ? 'var(--warn)' : undefined }}>{unheldHours} h</div><div className="l">unheld</div></div>
        <div className="kpi"><div className="v">{leave.length}</div><div className="l">on leave</div></div>
      </div>

      {closed ? <div className="card soft muted" style={{ marginTop: 10 }}>Closed on this day.</div> : (
        <div style={{ overflowX: 'auto', marginTop: 10 }}>
          <table className="grid" aria-label={`Admin roster for ${fmtDayShort(day)}`}>
            <thead><tr><th className="hour" />{zones.map(z => <th key={z.id}>{z.position === 0 ? 'In' : 'Z' + z.position}</th>)}<th>D</th></tr></thead>
            <tbody>
              {hours.map(hm => (
                <tr key={hm}>
                  <th className="hour">{hm.slice(0, 2)}</th>
                  {zones.map(z => {
                    const cs = inCell(z.id, 'zone', hm)
                    const approved = cs.filter(s => s.status === 'approved' && !onBreak(s.profile_id, hm))
                    const pend = cs.filter(s => s.status === 'pending')
                    const brk = cs.filter(s => s.status === 'approved' && onBreak(s.profile_id, hm))
                    const gap = approved.length === 0 ? (unheld ?? []).find(u => u.zone_id === z.id && new Date(u.cell_start).getTime() === cellStart(hm).getTime()) : undefined
                    const cls = approved.length ? 'ok' : brk.length ? 'brk' : pend.length ? 'pend' : gap ? 'gap' : ''
                    const text = approved.length ? initials(approved) + (pend.length ? '?' : '') : brk.length ? `${initials(brk)} brk` : pend.length ? initials(pend) + '?' : gap ? coverText(gap, zones) : ''
                    return <td key={z.id} className={cls} title={cs.map(s => `${s.full_name} (${s.status})`).join(', ')} onClick={() => setCell({ zoneId: z.id, hm })}>{text}</td>
                  })}
                  {(() => {
                    const demoHere = demoTimes.find(t => t >= hm && t < addMinutesHM(hm, settings.slot_minutes))
                    const cs = inCell(null, 'demo_host', hm)
                    const approved = cs.filter(s => s.status === 'approved'); const pend = cs.filter(s => s.status === 'pending')
                    const cls = approved.length ? 'ok' : pend.length ? 'pend' : demoHere ? 'gap' : ''
                    return <td className={cls} onClick={() => setCell({ zoneId: null, hm: demoHere ?? hm })}>{approved.length ? initials(approved) : pend.length ? initials(pend) + '?' : demoHere ?? ''}</td>
                  })()}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="legend"><span><i style={{ background: 'var(--surface-2)' }} />approved</span><span><i style={{ border: '1px dashed var(--brand)' }} />pending (?)</span><span><i style={{ background: 'var(--warn-soft)' }} />unheld · ↑ cover</span><span>brk = on break</span></div>
      {leave.length > 0 && <p className="note">On leave: {leave.map(s => s.full_name).join(', ')}</p>}

      <div className="sec">Pending approvals</div>
      {pending.length === 0 ? <div className="card soft muted small">Nothing waiting.</div> : pending.map(s => (
        <div className="card" key={s.id}>
          <div className="row">
            <span><span className="bcode">{s.full_name}</span> <span className="muted small">{s.zone ?? 'Demo host'} · {fmtHM(s.starts_at)}–{fmtHM(s.ends_at)}</span></span>
            <span className="row" style={{ gap: 6 }}>
              <button className="btn sm p" aria-label="Approve" onClick={() => act(() => api.setSlotStatus(s.id, 'approved'))}>✓</button>
              <button className="btn sm" aria-label="Reject" onClick={() => act(() => api.setSlotStatus(s.id, 'rejected'))}>✗</button>
            </span>
          </div>
        </div>
      ))}

      {cell && people && (
        <CellSheet day={day} zoneId={cell.zoneId} hm={cell.hm} zones={zones} people={people} settings={settings}
          slots={cell.zoneId == null ? inCell(null, 'demo_host', cell.hm) : inCell(cell.zoneId, 'zone', cell.hm)}
          onClose={() => setCell(null)}
          onAction={act} />
      )}
    </>
  )
}

function initials(rows: Array<{ full_name: string | null; profile_id?: string }>): string {
  const seen = new Set<string>()
  const names: string[] = []
  for (const r of rows) {
    const k = r.profile_id ?? r.full_name ?? '?'
    if (seen.has(k)) continue
    seen.add(k)
    names.push((r.full_name ?? '?').trim().split(/\s+/).slice(-1)[0][0]?.toUpperCase() ?? '?')
  }
  return names.length <= 2 ? names.join(' ') : `${names[0]} +${names.length - 1}`
}
function coverText(u: UnheldCell, zones: Array<{ id: number; name: string }>): string {
  const from = zones.find(z => z.id === Number(u.via?.split(':')[1]))
  return from ? `${from.name.replace('Zone ', 'Z').replace('Intro', 'In')}↑` : u.via === 'admin' ? 'adm↑' : ''
}

function CellSheet({ day, zoneId, hm, zones, people, settings, slots, onClose, onAction }: {
  day: string; zoneId: number | null; hm: string; zones: Array<{ id: number; name: string }>; people: Profile[]; settings: Settings; slots: SlotRow[]
  onClose: () => void; onAction: (fn: () => Promise<unknown>) => Promise<void>
}) {
  const api = useApi()
  const [who, setWho] = useState(people[0]?.id ?? '')
  const [zone, setZone] = useState<string>(zoneId == null ? 'demo' : String(zoneId))
  const [start, setStart] = useState(hm)
  const [end, setEnd] = useState(addMinutesHM(hm, zone === 'demo' ? settings.demo_minutes : settings.slot_minutes))
  const [cover, setCover] = useState(false)
  const title = zoneId == null ? 'Demo host' : zones.find(z => z.id === zoneId)!.name
  return (
    <Sheet title={`${title} · ${hm}`} sub={fmtDayShort(day)} onClose={onClose}>
      {slots.length > 0 && (
        <>
          <div className="sec">In this cell</div>
          {slots.map(s => (
            <div className="list-row" key={s.id}>
              <span><b>{s.full_name}</b> <span className="muted small">{fmtHM(s.starts_at)}–{fmtHM(s.ends_at)} · {s.status}{s.is_cover ? ' · cover' : ''}</span></span>
              <span className="row" style={{ gap: 6 }}>
                {s.status === 'pending' && <button className="btn sm p" onClick={() => onAction(() => api.setSlotStatus(s.id, 'approved'))}>✓</button>}
                {s.status === 'pending' && <button className="btn sm" onClick={() => onAction(() => api.setSlotStatus(s.id, 'rejected'))}>✗</button>}
                <button className="btn sm danger" onClick={() => onAction(() => api.deleteSlot(s.id))}>Remove</button>
              </span>
            </div>
          ))}
        </>
      )}
      <div className="sec">Add a slot (approved immediately)</div>
      <div className="field"><label>Who</label><select value={who} onChange={e => setWho(e.target.value)}>{people.map(p => <option key={p.id} value={p.id}>{p.full_name ?? p.email}</option>)}</select></div>
      <div className="field"><label>Where</label>
        <select value={zone} onChange={e => { setZone(e.target.value); setEnd(addMinutesHM(start, e.target.value === 'demo' ? settings.demo_minutes : settings.slot_minutes)) }}>
          {zones.map(z => <option key={z.id} value={String(z.id)}>{z.name}</option>)}<option value="demo">Demo host</option>
        </select></div>
      <div className="row">
        <div className="field" style={{ flex: 1 }}><label>From</label><input type="time" step={300} value={start} onChange={e => setStart(e.target.value)} /></div>
        <div className="field" style={{ flex: 1 }}><label>To</label><input type="time" step={300} value={end} onChange={e => setEnd(e.target.value)} /></div>
      </div>
      {zone !== 'demo' && <label className="row small" style={{ marginTop: 10, justifyContent: 'flex-start' }}><input type="checkbox" checked={cover} onChange={e => setCover(e.target.checked)} /> mark as cover (for a break or leave)</label>}
      <div className="actions">
        <button className="btn p" disabled={!who || end <= start} onClick={() => onAction(async () => {
          await api.bookSlot({ kind: zone === 'demo' ? 'demo_host' : 'zone', zone_id: zone === 'demo' ? null : Number(zone), profile_id: who,
            starts_at: localToDate(day, start).toISOString(), ends_at: localToDate(day, end).toISOString(), status: 'approved', is_cover: cover })
          onClose()
        })}>Add {start}–{end}</button>
        <button className="btn ghost" onClick={onClose}>Close</button>
      </div>
    </Sheet>
  )
}

// --------------------------------------------------------------------------- S7 batches
function Batches() {
  const api = useApi()
  const today = serviceDate()
  const [day, setDay] = useState(today)
  const [batches, reload] = useLive<BatchMetricsRow[]>(['batches', 'legs'], () => api.getBatchMetrics(day), [day], 30000)
  const [orphans, reloadO] = useLive<OrphanDeparture[]>(['demo_departures'], () => api.getOrphanDepartures(day), [day], 60000)
  const [demos] = useLive<DemoRow[]>(['demos'], () => api.getDemos(day), [day], 0)
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); reloadO() } catch (e) { alert((e as Error).message) } }
  const open = (batches ?? []).filter(b => b.status === 'active')
  const inc = (batches ?? []).filter(b => b.status === 'incomplete')
  return (
    <>
      <div className="daytabs"><button className="btn sm" onClick={() => setDay(addDays(day, -1))}>‹</button><span className="mono" style={{ alignSelf: 'center' }}>{fmtDayShort(day)}</span><button className="btn sm" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>›</button></div>

      <div className="sec">Still open</div>
      {open.length === 0 ? <div className="card soft muted small">No open batches.</div> : open.map(b => (
        <div className="card" key={b.id}>
          <div className="row"><span className="bcode">{b.code}</span><span className="tag brand">active · {b.legs} leg{b.legs === 1 ? '' : 's'}</span></div>
          <div className="row"><span className="muted small">{b.initial_count} visitors · {b.age_band} · created {fmtHM(b.created_at)}</span>
            <button className="btn sm" onClick={() => act(() => api.updateBatchStatus(b.id, 'incomplete', 'closed by admin'))}>Close as incomplete</button></div>
        </div>
      ))}

      <div className="sec">Incomplete</div>
      {inc.length === 0 ? <div className="card soft muted small">None.</div> : inc.map(b => (
        <div className="card warn" key={b.id}>
          <div className="row"><span className="bcode">{b.code}</span><span className="tag warn">incomplete · {b.closed_reason ?? ''}</span></div>
          <div className="row"><span className="muted small">{b.initial_count} visitors · {b.legs} legs · TOE so far {fmtInterval(b.sum_toe)}</span>
            <span className="row" style={{ gap: 6 }}>
              <button className="btn sm" onClick={() => act(() => api.updateBatchStatus(b.id, 'active'))}>Reopen</button>
              <button className="btn sm danger" onClick={() => { if (confirm(`Delete ${b.code} and its legs?`)) act(() => api.deleteBatch(b.id)) }}>Delete</button>
            </span></div>
        </div>
      ))}

      <div className="sec">"To demo" taps outside any demo window</div>
      {!orphans || orphans.length === 0 ? <div className="card soft muted small">None — every departure is attached to a demo.</div> : orphans.map(o => (
        <div className="card" key={o.id}>
          <div className="row"><span><span className="bcode">{o.code}</span> <span className="muted small">{o.n} left {o.zone} at {fmtHM(o.at)}</span></span>
            <select defaultValue="" onChange={e => { if (e.target.value) act(() => api.reassignDeparture(o.id, e.target.value)) }}>
              <option value="">attach to demo…</option>
              {(demos ?? []).map(d => <option key={d.id} value={d.id}>{fmtHM(d.scheduled_at)}</option>)}
            </select></div>
        </div>
      ))}
    </>
  )
}

// --------------------------------------------------------------------------- S7 settings
function SettingsView() {
  const api = useApi()
  const settings = useSettings()!
  const { reloadSettings } = useStore()
  const [draft, setDraft] = useState<Settings>(settings)
  const [saved, setSaved] = useState<string | null>(null)
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings])

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft(d => ({ ...d, [k]: v }))
  const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean)

  const save = async () => {
    const keys = (Object.keys(draft) as (keyof Settings)[]).filter(k => JSON.stringify(draft[k]) !== JSON.stringify(settings[k]))
    try {
      for (const k of keys) await api.updateSetting(k, draft[k])
      await reloadSettings(); setSaved(`Saved ${keys.length} setting${keys.length === 1 ? '' : 's'}`)
      setTimeout(() => setSaved(null), 2500)
    } catch (e) { alert((e as Error).message) }
  }

  return (
    <>
      <div className="card">
        <div className="sec" style={{ marginTop: 0 }}>Hours &amp; roster</div>
        <div className="row">
          <div className="field" style={{ flex: 1 }}><label>Opens</label><input type="time" value={draft.open_time} onChange={e => set('open_time', e.target.value)} /></div>
          <div className="field" style={{ flex: 1 }}><label>Closes · auto-close</label><input type="time" value={draft.close_time} onChange={e => set('close_time', e.target.value)} /></div>
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1 }}><label>Grid (minutes)</label><input type="number" min={15} step={15} value={draft.slot_minutes} onChange={e => set('slot_minutes', Number(e.target.value))} /></div>
          <div className="field" style={{ flex: 1 }}><label>Booking horizon (days)</label><input type="number" min={0} value={draft.booking_horizon_days} onChange={e => set('booking_horizon_days', Number(e.target.value))} /></div>
        </div>
        <div className="field"><label>Closed weekdays (1 = Mon … 7 = Sun)</label><input value={draft.closed_isodows.join(', ')} onChange={e => set('closed_isodows', list(e.target.value).map(Number).filter(n => n >= 1 && n <= 7))} /></div>
      </div>
      <div className="card">
        <div className="sec" style={{ marginTop: 0 }}>Batches</div>
        <div className="row">
          <div className="field" style={{ flex: 1 }}><label>Max head-count</label><input type="number" min={1} value={draft.headcount_max} onChange={e => set('headcount_max', Number(e.target.value))} /></div>
          <div className="field" style={{ flex: 1 }}><label>Undo window (s)</label><input type="number" min={0} value={draft.undo_seconds} onChange={e => set('undo_seconds', Number(e.target.value))} /></div>
        </div>
        <div className="field"><label>Age bands (comma-separated)</label><input value={draft.age_bands.join(', ')} onChange={e => set('age_bands', list(e.target.value))} /></div>
      </div>
      <div className="card">
        <div className="sec" style={{ marginTop: 0 }}>Demos</div>
        <div className="field"><label>Weekday times</label><input value={draft.demo_times_weekday.join(', ')} onChange={e => set('demo_times_weekday', list(e.target.value))} placeholder="11:00, 14:00, 17:00" /></div>
        <div className="field"><label>Weekend times</label><input value={draft.demo_times_weekend.join(', ')} onChange={e => set('demo_times_weekend', list(e.target.value))} /></div>
        <div className="row">
          <div className="field" style={{ flex: 1 }}><label>Demo length (min)</label><input type="number" min={5} value={draft.demo_minutes} onChange={e => set('demo_minutes', Number(e.target.value))} /></div>
          <div className="field" style={{ flex: 1 }}><label>"To demo" window before (min)</label><input type="number" min={0} value={draft.departure_window_minutes} onChange={e => set('departure_window_minutes', Number(e.target.value))} /></div>
        </div>
        <button className="btn sm" style={{ marginTop: 10 }} onClick={async () => { const n = await api.createTodaysDemos(); setSaved(`${n} demo${n === 1 ? '' : 's'} created for today`); setTimeout(() => setSaved(null), 2500) }}>Create today's demos now</button>
      </div>
      <div className="card soft">
        <div className="sec" style={{ marginTop: 0 }}>Access (set at deploy)</div>
        <div className="small">Domains: {settings.allowed_domains.join(', ')}</div>
        <div className="small">Admins: {settings.admin_emails.length ? settings.admin_emails.join(', ') : '— none set —'}</div>
      </div>
      <div className="row">
        <button className="btn p block" disabled={!dirty} onClick={save}>Save changes</button>
      </div>
      {saved && <p className="note" role="status">{saved}</p>}
    </>
  )
}
