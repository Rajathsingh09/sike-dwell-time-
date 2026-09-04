// S3 My zone · S4 New batch · S5 Start sheet · S3b Undo · S9 Demo host
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useApi, useLive, useNow, useSession, useSettings, useZones } from '../lib/store'
import { useTaps } from '../lib/taps'
import { Empty, LiveSeconds, Sheet, Stepper, Timer } from '../components/ui'
import { fmtHM, fmtInterval, serviceDate } from '../lib/time'
import type { DemoRow, EngagingRow, OnNowRow, QueueRow, SlotRow, Zone } from '../lib/types'

type Post = { kind: 'zone'; zone: Zone; via: string } | { kind: 'demo' }

export default function MyZone() {
  const api = useApi()
  const { profile } = useSession()
  const zones = useZones()
  const me = profile!.id
  const today = serviceDate()

  const [onNow] = useLive<OnNowRow[]>(['slots'], () => api.getOnNow(), [], 15000)
  const [mySlots] = useLive<SlotRow[]>(['slots'], () => api.getSlots(today, today).then(r => r.filter(s => s.profile_id === me)), [today, me], 60000)

  const posts = useMemo<Post[]>(() => {
    if (!onNow) return []
    const out: Post[] = []
    for (const z of zones) {
      const h = onNow.find(r => r.zone_id === z.id && r.profile_id === me)
      if (h) out.push({ kind: 'zone', zone: z, via: h.via })
    }
    if (onNow.some(r => r.zone_id == null && r.profile_id === me)) out.push({ kind: 'demo' })
    if (profile!.role === 'admin' && out.length === 0) for (const z of zones) out.push({ kind: 'zone', zone: z, via: 'admin' })
    return out
  }, [onNow, zones, me, profile])

  const [sel, setSel] = useState<string>('')
  useEffect(() => {
    if (posts.length && !posts.some(p => key(p) === sel)) setSel(key(posts[0]))
  }, [posts, sel])
  const post = posts.find(p => key(p) === sel) ?? posts[0]

  if (!onNow) return <main className="screen"><div className="empty muted">Loading…</div></main>
  if (!post) {
    return (
      <main className="screen">
        <div className="screen-head"><h1>My zone</h1></div>
        <Empty>
          <p>You hold no zone right now.</p>
          <p className="small">Book a slot on the <Link to="/roster">Roster</Link>, or wait for an admin to approve your booking.</p>
        </Empty>
      </main>
    )
  }

  return (
    <main className="screen">
      {posts.length > 1 && (
        <div className="segment" role="tablist" aria-label="Your posts" style={{ marginBottom: 12 }}>
          {posts.map(p => <button key={key(p)} role="tab" aria-selected={key(p) === sel} className={key(p) === sel ? 'on' : ''} onClick={() => setSel(key(p))}>{label(p)}</button>)}
        </div>
      )}
      {post.kind === 'zone'
        ? <ZoneView zone={post.zone} via={post.via} onNow={onNow} mySlots={mySlots ?? []} />
        : <DemoHostView />}
    </main>
  )
}

const key = (p: Post) => p.kind === 'zone' ? `z${p.zone.id}` : 'demo'
const label = (p: Post) => p.kind === 'zone' ? p.zone.name : 'Demo host'

// --------------------------------------------------------------------------- zone
function ZoneView({ zone, via, onNow, mySlots }: { zone: Zone; via: string; onNow: OnNowRow[]; mySlots: SlotRow[] }) {
  const api = useApi()
  const settings = useSettings()!
  const { profile } = useSession()
  const { tap } = useTaps()
  const now = useNow(15000)
  const today = serviceDate()
  const me = profile!.id

  const [engaging, reloadEng] = useLive<EngagingRow[]>(['legs', 'batches', 'demo_departures'], () => api.getEngaging(zone.id), [zone.id], 20000)
  const [queue, reloadQ] = useLive<QueueRow[]>(['legs', 'batches', 'demo_departures'], () => api.getQueue(zone.id), [zone.id], 20000)
  const [daily] = useLive(['legs', 'batches'], () => api.getZoneDaily(today), [today], 60000)
  const mine = daily?.find(r => r.zone_id === zone.id)

  const others = onNow.filter(r => r.zone_id === zone.id && r.profile_id !== me)
  const mySlot = mySlots.find(s => s.kind === 'zone' && s.zone_id === zone.id && s.status === 'approved' && new Date(s.starts_at) <= now && new Date(s.ends_at) > now)
  const [startFor, setStartFor] = useState<QueueRow | null>(null)
  const [demoFor, setDemoFor] = useState<EngagingRow | null>(null)
  const [breakOpen, setBreakOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id)
    try { await fn(); reloadEng(); reloadQ() } catch { /* shown by Toasts */ } finally { setBusy(null) }
  }

  const sub = [
    others.length ? `You + ${others.map(o => shortName(o.full_name)).join(', ')}` : 'You',
    via.startsWith('cover') ? 'covering' : via === 'admin' ? 'as admin' : null,
    mySlot ? `until ${fmtHM(mySlot.ends_at)}` : null
  ].filter(Boolean).join(' · ')

  return (
    <>
      <div className="screen-head">
        <h1>{zone.name}</h1>
        <div className="sub">{sub}{mySlot && <><br /><button className="btn ghost sm" onClick={() => setBreakOpen(true)}>Take a break</button></>}</div>
      </div>

      {zone.position === 0 && <NewBatch zoneId={zone.id} onDone={() => { reloadEng(); reloadQ() }} />}

      <div className="sec">Now engaging</div>
      {!engaging ? <div className="muted small">Loading…</div> : engaging.length === 0 ? <div className="card soft muted small">No batch in {zone.name} right now.</div> :
        engaging.map(e => (
          <div className="card hi" key={e.leg_id}>
            <div className="row"><span className="bcode">{e.code}</span><span className="muted small">{e.effective_count} visitors · {e.age_band}</span></div>
            <Timer since={e.started_at} />
            <button className="btn toe block big" disabled={busy === e.leg_id}
              onClick={() => run(e.leg_id, () => tap('done', { zone_id: zone.id, batch_id: e.batch_id }, `Done · ${e.code}`))}>DONE</button>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn sm" onClick={() => setDemoFor(e)}>To demo…</button>
              <span className="muted small">{e.effective_count !== e.count_in ? `effective ${e.effective_count} of ${e.count_in}` : `since ${fmtHM(e.started_at)}`}</span>
            </div>
          </div>
        ))}

      {zone.position > 0 && (
        <>
          <div className="sec">Heading to you</div>
          {!queue ? <div className="muted small">Loading…</div> : queue.length === 0 ? <div className="card soft muted small">Nothing on the way yet.</div> :
            queue.map(q => (
              <div className="card" key={q.batch_id}>
                <div className="row">
                  <span className="bcode">{q.code}</span>
                  {q.stage === 'in_transit'
                    ? <span className="tag tot">in transit · <LiveSeconds since={q.done_at!} /></span>
                    : <span className="tag grey">engaging at {q.from_zone} · <LiveSeconds since={q.started_at} /></span>}
                </div>
                <div className="row">
                  <span className="muted small">{q.effective_count} visitors · {q.age_band} · from {q.from_zone}</span>
                  <button className="btn sm p" disabled={q.stage !== 'in_transit'} onClick={() => setStartFor(q)}>START</button>
                </div>
              </div>
            ))}
        </>
      )}

      <div className="card soft" style={{ marginTop: 14 }}>
        <div className="row"><span className="muted small">Today · {zone.name}</span><span className="muted small">{mine?.legs_done ?? 0} {mine?.legs_done === 1 ? 'batch' : 'batches'} done</span></div>
        <div className="row"><span className="tag toe">avg TOE {fmtInterval(mine?.avg_toe)}</span>{zone.position > 0 && <span className="tag tot">avg ToT-in {fmtInterval(mine?.avg_tot_in)}</span>}</div>
      </div>

      {startFor && (
        <StartSheet q={startFor} max={settings.headcount_max} onClose={() => setStartFor(null)}
          onConfirm={async n => { const q = startFor; setStartFor(null); await run(q.batch_id, () => tap('start', { zone_id: zone.id, batch_id: q.batch_id, count: n }, `Started · ${q.code}`)) }} />
      )}
      {demoFor && (
        <ToDemoSheet e={demoFor} onClose={() => setDemoFor(null)}
          onConfirm={async n => { const e = demoFor; setDemoFor(null); await run(e.leg_id, () => tap('to_demo', { zone_id: zone.id, batch_id: e.batch_id, count: n }, `To demo · ${n} from ${e.code}`)) }} />
      )}
      {breakOpen && (
        <Sheet title="Take a break" sub={`${zone.name} falls to cover while you are away`} onClose={() => setBreakOpen(false)}>
          <div className="chips" style={{ marginTop: 12 }}>
            {[15, 30, 45].map(m => (
              <button key={m} className="chip" onClick={async () => {
                const s = new Date(); const e = new Date(s.getTime() + m * 60000)
                try { await api.bookSlot({ kind: 'break', zone_id: null, profile_id: me, starts_at: s.toISOString(), ends_at: e.toISOString() }) } catch { /* ignore */ }
                setBreakOpen(false)
              }}>{m} min</button>
            ))}
          </div>
          <p className="note">Alerts for {zone.name} go to the previous zone's holder until you are back. Ask an admin if someone should cover explicitly.</p>
        </Sheet>
      )}
    </>
  )
}

function shortName(n: string | null) { return (n ?? '').split(' ').slice(-1)[0] || '—' }

// --------------------------------------------------------------------------- S4
function NewBatch({ zoneId, onDone }: { zoneId: number; onDone: () => void }) {
  const settings = useSettings()!
  const { tap } = useTaps()
  const [count, setCount] = useState(20)
  const [band, setBand] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="card">
      <div className="sec" style={{ marginTop: 0 }}>New batch · head-count</div>
      <Stepper value={count} onChange={setCount} min={1} max={settings.headcount_max} />
      <div className="sec">Age band</div>
      <div className="chips">
        {settings.age_bands.map(b => <button key={b} className={'chip' + (band === b ? ' on' : '')} onClick={() => setBand(b)}>{b}</button>)}
      </div>
      <button className="btn p block big" style={{ marginTop: 14 }} disabled={!band || busy} onClick={async () => {
        setBusy(true)
        try { await tap('start', { zone_id: zoneId, count, age_band: band }, `Started new batch · ${count} visitors`); setBand(null); setCount(20); onDone() }
        catch { /* Toasts */ } finally { setBusy(false) }
      }}>START</button>
    </div>
  )
}

// --------------------------------------------------------------------------- S5
function StartSheet({ q, max, onClose, onConfirm }: { q: QueueRow; max: number; onClose: () => void; onConfirm: (n: number) => void }) {
  const [n, setN] = useState(q.effective_count)
  return (
    <Sheet title={`Start ${q.code}`} sub={`from ${q.from_zone}`} onClose={onClose}>
      <p className="note">Head-count — change it if people left or joined. Pre-filled with {q.from_zone}'s count.</p>
      <Stepper value={n} onChange={setN} min={1} max={max} />
      <div className="actions">
        <button className="btn p big" onClick={() => onConfirm(n)}>START · ToT ends here</button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

function ToDemoSheet({ e, onClose, onConfirm }: { e: EngagingRow; onClose: () => void; onConfirm: (n: number) => void }) {
  const [n, setN] = useState(Math.min(e.effective_count, Math.max(1, Math.round(e.effective_count / 2))))
  return (
    <Sheet title={`To demo · ${e.code}`} sub={`${e.effective_count} in the batch now`} onClose={onClose}>
      <p className="note">How many are leaving for the demo? The batch continues with the rest.</p>
      <Stepper value={n} onChange={setN} min={1} max={e.effective_count} />
      <div className="actions">
        <button className="btn p big" onClick={() => onConfirm(n)}>{n} left for the demo</button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

// --------------------------------------------------------------------------- S9
function DemoHostView() {
  const api = useApi()
  const { tap } = useTaps()
  const today = serviceDate()
  const [demos, reload] = useLive<DemoRow[]>(['demos', 'demo_departures'], () => api.getDemos(today), [today], 15000)
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const running = demos?.find(d => d.status === 'running')
  const next = demos?.find(d => d.status === 'planned')

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); reload() } catch { /* Toasts */ } finally { setBusy(false) } }

  return (
    <>
      <div className="screen-head"><h1>Demo host</h1><div className="sub">{demos?.length ?? 0} demos today</div></div>
      {!demos ? <div className="muted small">Loading…</div> : (
        <>
          {demos.filter(d => d.status === 'done' || d.status === 'incomplete').map(d => (
            <div className="card" key={d.id}>
              <div className="row"><span className="bcode">{fmtHM(d.scheduled_at)}</span><span className={'tag ' + (d.status === 'done' ? 'toe' : 'warn')}>{d.status} · {fmtInterval(d.duration)}</span></div>
              <div className="row"><span className="muted small">attended {d.attendance}{d.by_zone ? ` (${Object.entries(d.by_zone).map(([z, n]) => `${z.replace('Zone ', 'Z')} ${n}`).join(' · ')})` : ''}</span>
                <span className="muted small">{d.host_headcount != null ? `host count ${d.host_headcount}` : ''}</span></div>
            </div>
          ))}
          {running ? (
            <>
              <div className="sec">Now</div>
              <div className="card hi">
                <div className="row"><span className="bcode">Demo · {fmtHM(running.scheduled_at)}</span><span className="muted small">started {fmtHM(running.started_at!)}</span></div>
                <Timer since={running.started_at!} />
                <div className="row"><span className="muted small">attended so far (from "to demo" taps)</span><span className="pill-num">{running.attendance}</span></div>
                {running.by_zone && <div className="muted small">{Object.entries(running.by_zone).map(([z, n]) => `${z} ${n}`).join(' · ')}</div>}
                <div className="sec">Your head-count (optional)</div>
                <Stepper value={count ?? running.attendance} onChange={setCount} min={0} max={1000} />
                <button className="btn toe block big" disabled={busy} onClick={() => run(() => tap('demo_done', { demo_id: running.id, count }, `Demo done · ${fmtHM(running.scheduled_at)}`))}>DONE</button>
              </div>
            </>
          ) : next ? (
            <>
              <div className="sec">Next</div>
              <div className="card">
                <div className="row"><span className="bcode">Demo · {fmtHM(next.scheduled_at)}</span><span className="tag grey">planned</span></div>
                <button className="btn p block big" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(() => tap('demo_start', { demo_id: next.id }, `Demo started · ${fmtHM(next.scheduled_at)}`))}>START demo</button>
                <p className="note">Every zone holder gets "Demo started — expect departures".</p>
              </div>
            </>
          ) : <div className="card soft muted small">No more demos today.</div>}
          {demos.filter(d => d.status === 'planned' && d.id !== next?.id).map(d => (
            <div className="card" key={d.id}><div className="row"><span className="bcode">{fmtHM(d.scheduled_at)}</span><span className="tag grey">upcoming</span></div></div>
          ))}
        </>
      )}
    </>
  )
}
