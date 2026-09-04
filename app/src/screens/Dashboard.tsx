// S6 · Dashboard (FR-17, FR-18) — one day per view; per-zone ToT + TOE bars on one scale; demos
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useApi, useLive, useSession, useZones } from '../lib/store'
import { addDays, fmtDate, fmtDuration, fmtHM, fmtInterval, intervalToSeconds, serviceDate } from '../lib/time'
import type { BatchMetricsRow, DemoRow, ZoneDailyRow } from '../lib/types'

export default function Dashboard() {
  const api = useApi()
  const zones = useZones()
  const { profile } = useSession()
  const today = serviceDate()
  const [day, setDay] = useState(today)

  const [daily] = useLive<ZoneDailyRow[]>(['legs', 'batches', 'demo_departures'], () => api.getZoneDaily(day), [day], 30000)
  const [batches] = useLive<BatchMetricsRow[]>(['legs', 'batches', 'demo_departures'], () => api.getBatchMetrics(day), [day], 30000)
  const [demos] = useLive<DemoRow[]>(['demos', 'demo_departures'], () => api.getDemos(day), [day], 30000)

  const kpi = useMemo(() => {
    const b = batches ?? []
    const complete = b.filter(x => x.status === 'complete')
    const dwell = complete.map(x => intervalToSeconds(x.total_dwell)).filter((x): x is number => x != null)
    return {
      total: b.length, complete: complete.length, incomplete: b.filter(x => x.status === 'incomplete').length, active: b.filter(x => x.status === 'active').length,
      avgDwell: dwell.length ? dwell.reduce((a, c) => a + c, 0) / dwell.length : null,
      visitors: b.reduce((a, x) => a + x.initial_count, 0)
    }
  }, [batches])

  const rows = zones.map(z => daily?.find(r => r.zone_id === z.id))
  const maxSec = Math.max(1, ...rows.map(r => (intervalToSeconds(r?.avg_toe) ?? 0) + (intervalToSeconds(r?.avg_tot_in) ?? 0)))

  return (
    <main className="screen">
      <div className="screen-head">
        <h1>Dashboard</h1>
        <div className="sub row" style={{ gap: 6 }}>
          <button className="btn sm" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <span className="mono">{fmtDate(day)}</span>
          <button className="btn sm" aria-label="Next day" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>›</button>
        </div>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="v">{kpi.total}</div><div className="l">batches</div></div>
        <div className="kpi"><div className="v">{kpi.complete}</div><div className="l">complete</div></div>
        <div className="kpi"><div className="v" style={{ color: kpi.incomplete ? 'var(--warn)' : undefined }}>{kpi.incomplete}</div><div className="l">incomplete</div></div>
        <div className="kpi"><div className="v">{kpi.avgDwell != null ? fmtDuration(kpi.avgDwell) : '—'}</div><div className="l">avg dwell</div></div>
      </div>

      <div className="sec">By zone</div>
      <div className="card">
        <table className="data">
          <thead><tr><th>Zone</th><th className="n">done</th><th className="n">avg TOE</th><th className="n">avg ToT-in</th></tr></thead>
          <tbody>
            {zones.map((z, i) => {
              const r = rows[i]
              return <tr key={z.id}><td>{z.name}</td><td className="n">{r?.legs_done ?? 0}</td><td className="n" style={{ color: 'var(--toe)' }}>{fmtInterval(r?.avg_toe)}</td><td className="n" style={{ color: 'var(--tot)' }}>{z.position === 0 ? '—' : fmtInterval(r?.avg_tot_in)}</td></tr>
            })}
          </tbody>
        </table>
        <div className="bars" aria-hidden="true">
          {zones.map((z, i) => {
            const toe = intervalToSeconds(rows[i]?.avg_toe) ?? 0
            const tot = z.position === 0 ? 0 : intervalToSeconds(rows[i]?.avg_tot_in) ?? 0
            return (
              <div className="bar" key={z.id}>
                <span className="z">{z.name.replace('Zone ', 'Z')}</span>
                <span className="track">{tot > 0 && <i className="tot" style={{ width: `${(tot / maxSec) * 100}%` }} />}{toe > 0 && <i className="toe" style={{ width: `${(toe / maxSec) * 100}%` }} />}</span>
              </div>
            )
          })}
        </div>
        <div className="legend"><span><i style={{ background: 'var(--tot)' }} />ToT-in</span><span><i style={{ background: 'var(--toe)' }} />TOE</span><span>minutes, one scale · Incomplete batches excluded</span></div>
      </div>

      <div className="sec">Demos</div>
      {!demos || demos.length === 0 ? <div className="card soft muted small">No demos on this day.</div> : demos.map(d => (
        <div className="card" key={d.id}>
          <div className="row"><span className="bcode">{fmtHM(d.scheduled_at)}</span><span className={'tag ' + (d.status === 'done' ? 'toe' : d.status === 'running' ? 'brand' : d.status === 'incomplete' ? 'warn' : 'grey')}>{d.status}{d.duration ? ` · ${fmtInterval(d.duration)}` : ''}</span></div>
          <div className="row small muted"><span>attended <b>{d.attendance}</b>{d.by_zone ? ` (${Object.entries(d.by_zone).map(([z, n]) => `${z.replace('Zone ', 'Z')} ${n}`).join(' · ')})` : ''}</span><span>{d.host_headcount != null ? `host count ${d.host_headcount}` : ''}</span></div>
        </div>
      ))}

      <div className="sec">Batches</div>
      {!batches ? <div className="muted small">Loading…</div> : batches.length === 0 ? <div className="card soft muted small">No batches on this day.</div> : (
        <div className="card" style={{ padding: '4px 10px' }}>
          <table className="data">
            <thead><tr><th>Batch</th><th className="n">count</th><th>band</th><th>status</th><th className="n">dwell</th></tr></thead>
            <tbody>
              {batches.map(b => (
                <tr key={b.id}>
                  <td className="bcode">{b.code}{b.clock_skew ? <span title="phone clock differed from server time"> ⚑</span> : ''}</td>
                  <td className="n">{b.initial_count}{b.departed_to_demo ? <span className="muted"> −{b.departed_to_demo}</span> : ''}</td>
                  <td className="small">{b.age_band}</td>
                  <td><span className={'tag ' + (b.status === 'complete' ? 'toe' : b.status === 'incomplete' ? 'warn' : 'brand')}>{b.status}</span></td>
                  <td className="n">{fmtInterval(b.total_dwell)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {profile?.role === 'admin' && (
        <div className="row" style={{ marginTop: 16 }}>
          <Link className="btn block" to="/admin">Admin · day view, incomplete batches, settings</Link>
        </div>
      )}
      <p className="note" style={{ marginTop: 16 }}>TOE = Done − Start inside a zone · ToT = next Start − previous Done · dwell = Zone 4 Done − Intro Start.</p>
    </main>
  )
}
