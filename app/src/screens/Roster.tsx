// S2 · Roster (FR-04, FR-05, FR-05b) — day tabs, "On now", zones × hours grid, book by tapping a cell
import { useMemo, useState } from 'react'
import { useApi, useLive, useNow, useSession, useSettings, useZones } from '../lib/store'
import { Sheet } from '../components/ui'
import { addDays, addMinutesHM, fmtDayShort, fmtHM, gridStarts, isoDow, localToDate, serviceDate } from '../lib/time'
import type { OnNowRow, SlotRow, UnheldCell } from '../lib/types'

export default function Roster() {
  const api = useApi()
  const settings = useSettings()!
  const zones = useZones()
  const { profile } = useSession()
  const me = profile!.id
  const now = useNow(30000)
  const today = serviceDate(now)
  const days = useMemo(() => Array.from({ length: settings.booking_horizon_days + 1 }, (_, i) => addDays(today, i)), [today, settings.booking_horizon_days])
  const [day, setDay] = useState(today)
  const closed = settings.closed_isodows.includes(isoDow(day))

  const [onNow] = useLive<OnNowRow[]>(['slots'], () => api.getOnNow(), [], 15000)
  const [slots, reload] = useLive<SlotRow[]>(['slots'], () => api.getSlots(days[0], days[days.length - 1]), [days.join()], 30000)
  const [unheld] = useLive<UnheldCell[]>(['slots'], () => api.getUnheld(day), [day], 60000)

  const hours = gridStarts(settings.open_time, settings.close_time, settings.slot_minutes)
  const demoTimes = isoDow(day) >= 6 ? settings.demo_times_weekend : settings.demo_times_weekday

  const [book, setBook] = useState<{ zoneId: number | null; hm: string } | null>(null)
  const [manage, setManage] = useState<SlotRow | null>(null)
  const [leave, setLeave] = useState(false)

  const daySlots = (slots ?? []).filter(s => s.service_date === day)
  const cellStart = (hm: string) => localToDate(day, hm)
  const cellEnd = (hm: string) => localToDate(day, addMinutesHM(hm, settings.slot_minutes))
  const covering = (zoneId: number | null, kind: 'zone' | 'demo_host', hm: string) =>
    daySlots.filter(s => s.kind === kind && (kind === 'demo_host' || s.zone_id === zoneId) && s.status !== 'rejected' && s.status !== 'cancelled'
      && new Date(s.starts_at) < cellEnd(hm) && new Date(s.ends_at) > cellStart(hm))

  const onLeave = daySlots.filter(s => s.kind === 'leave' && s.status === 'approved')
  const myLeave = onLeave.some(s => s.profile_id === me)

  return (
    <main className="screen">
      <div className="screen-head"><h1>Roster</h1><div className="sub">{fmtDayShort(day)}{closed ? ' · closed' : ''}</div></div>

      <div className="row">
        <div className="daytabs" role="tablist">
          {days.map(d => <button key={d} role="tab" aria-selected={d === day} className={'chip sm' + (d === day ? ' on' : '') + (settings.closed_isodows.includes(isoDow(d)) ? ' off' : '')} onClick={() => setDay(d)}>{d === today ? 'Today' : fmtDayShort(d).slice(0, 3)}</button>)}
        </div>
        <button className="btn sm" onClick={() => setLeave(true)}>Mark leave</button>
      </div>

      {day === today && (
        <>
          <div className="sec">On now · {fmtHM(now)}</div>
          <div className="card" style={{ padding: '8px 10px' }}>
            <div className="onnow">
              {zones.map(z => {
                const hs = (onNow ?? []).filter(r => r.zone_id === z.id)
                const mineHere = hs.some(h => h.profile_id === me)
                const cover = hs.length > 0 && hs.every(h => h.via !== 'slot')
                return (
                  <div key={z.id} className={mineHere ? 'you' : cover ? 'gap' : ''}>
                    {z.name.replace('Zone ', 'Z')}
                    <b title={hs.map(h => h.full_name ?? '').join(', ')}>{hs.length === 0 ? '—' : mineHere ? 'You' : initials(hs)}{cover ? '↑' : ''}</b>
                  </div>
                )
              })}
              <div>{'Demo'}<b>{initials((onNow ?? []).filter(r => r.zone_id == null)) || '—'}</b></div>
            </div>
          </div>
        </>
      )}

      {closed ? <div className="card soft muted">PARSEC Whitefield is closed on this day.</div> : (
        <>
          <div className="sec">{day === today ? 'Today' : fmtDayShort(day)} · tap an empty cell to book</div>
          <div style={{ overflowX: 'auto' }}>
            <table className="grid" aria-label={`Roster for ${fmtDayShort(day)}`}>
              <thead>
                <tr><th className="hour" /> {zones.map(z => <th key={z.id}>{z.position === 0 ? 'In' : 'Z' + z.position}</th>)}<th>D</th></tr>
              </thead>
              <tbody>
                {hours.map(hm => {
                  const past = cellEnd(hm) < now
                  return (
                    <tr key={hm}>
                      <th className="hour">{hm.slice(0, 2)}</th>
                      {zones.map(z => {
                        const cs = covering(z.id, 'zone', hm)
                        const approved = cs.filter(s => s.status === 'approved')
                        const mine = cs.find(s => s.profile_id === me)
                        const gap = approved.length === 0 ? (unheld ?? []).find(u => u.zone_id === z.id && new Date(u.cell_start).getTime() === cellStart(hm).getTime()) : undefined
                        const cls = mine ? (mine.status === 'approved' ? 'me' : 'pend') : approved.length ? 'ok' : gap ? 'gap' : ''
                        const text = mine ? (mine.status === 'approved' ? 'You' : 'You?') : approved.length ? initials(approved) : gap?.via?.startsWith('cover') ? coverText(gap, zones) : ''
                        return (
                          <td key={z.id} className={cls + (past ? ' past' : '')} title={cs.map(s => `${s.full_name} (${s.status})`).join(', ')}
                            onClick={() => { if (past) return; if (mine) setManage(mine); else setBook({ zoneId: z.id, hm }) }}>{text}</td>
                        )
                      })}
                      {(() => {
                        const demoHere = demoTimes.find(t => t >= hm && t < addMinutesHM(hm, settings.slot_minutes))
                        const cs = covering(null, 'demo_host', hm)
                        const mine = cs.find(s => s.profile_id === me)
                        const approved = cs.filter(s => s.status === 'approved')
                        const cls = mine ? (mine.status === 'approved' ? 'me' : 'pend') : approved.length ? 'ok' : demoHere ? 'gap' : ''
                        return (
                          <td className={cls + (past ? ' past' : '')} title={demoHere ? `Demo at ${demoHere}` : ''}
                            onClick={() => { if (past || !demoHere) return; if (mine) setManage(mine); else setBook({ zoneId: null, hm: demoHere }) }}>
                            {mine ? (mine.status === 'approved' ? 'You' : 'You?') : approved.length ? initials(approved) : demoHere ? demoHere : ''}
                          </td>
                        )
                      })()}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="legend">
            <span><i style={{ background: 'var(--surface-2)' }} />approved</span>
            <span><i style={{ background: 'var(--brand)' }} />you</span>
            <span><i style={{ border: '1px dashed var(--brand)' }} />waiting for approval</span>
            <span><i style={{ background: 'var(--warn-soft)' }} />unheld · ↑ = cover from previous zone</span>
          </div>
          {onLeave.length > 0 && <p className="note">On leave: {onLeave.map(s => s.full_name).join(', ')}</p>}
        </>
      )}

      {book && (
        <BookSheet zoneName={book.zoneId == null ? 'Demo host' : zones.find(z => z.id === book.zoneId)!.name} day={day} hm={book.hm}
          slotMinutes={book.zoneId == null ? settings.demo_minutes : settings.slot_minutes} closeTime={settings.close_time}
          onClose={() => setBook(null)}
          onConfirm={async (endHm) => {
            const b = book; setBook(null)
            try {
              await api.bookSlot({ kind: b.zoneId == null ? 'demo_host' : 'zone', zone_id: b.zoneId, profile_id: me, starts_at: localToDate(day, b.hm).toISOString(), ends_at: localToDate(day, endHm).toISOString() })
              reload()
            } catch (e) { alert((e as Error).message) }
          }} />
      )}
      {manage && (
        <Sheet title={`${manage.zone ?? 'Demo host'} · ${fmtHM(manage.starts_at)}–${fmtHM(manage.ends_at)}`} sub={manage.status} onClose={() => setManage(null)}>
          <p className="note">{manage.status === 'pending' ? 'Waiting for an admin to approve.' : manage.status === 'approved' ? `Approved${manage.approved_by_name ? ' by ' + manage.approved_by_name : ''}.` : manage.status}</p>
          <div className="actions">
            {(manage.status === 'pending' || manage.status === 'approved') && new Date(manage.ends_at) > now && (
              <button className="btn danger" onClick={async () => { const m = manage; setManage(null); try { await api.setSlotStatus(m.id, 'cancelled'); reload() } catch (e) { alert((e as Error).message) } }}>Cancel this booking</button>
            )}
            <button className="btn ghost" onClick={() => setManage(null)}>Close</button>
          </div>
        </Sheet>
      )}
      {leave && (
        <LeaveSheet today={today} onClose={() => setLeave(false)} already={myLeave ? day : null}
          onConfirm={async d => {
            setLeave(false)
            try { await api.bookSlot({ kind: 'leave', zone_id: null, profile_id: me, starts_at: localToDate(d, '00:00').toISOString(), ends_at: localToDate(d, '23:59').toISOString() }); reload() }
            catch (e) { alert((e as Error).message) }
          }} />
      )}
    </main>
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
  return from ? `${from.name.replace('Zone ', 'Z').replace('Intro', 'In')}↑` : '↑'
}

function BookSheet({ zoneName, day, hm, slotMinutes, closeTime, onClose, onConfirm }: { zoneName: string; day: string; hm: string; slotMinutes: number; closeTime: string; onClose: () => void; onConfirm: (endHm: string) => void }) {
  const options: string[] = []
  for (let k = 1; k <= 6; k++) { const e = addMinutesHM(hm, slotMinutes * k); if (e > closeTime) break; options.push(e) }
  const [end, setEnd] = useState(options[0] ?? addMinutesHM(hm, slotMinutes))
  return (
    <Sheet title={`Book ${zoneName}`} sub={`${fmtDayShort(day)} · from ${hm}`} onClose={onClose}>
      <div className="sec">Until</div>
      <div className="chips">{options.map(e => <button key={e} className={'chip' + (e === end ? ' on' : '')} onClick={() => setEnd(e)}>{e}</button>)}</div>
      <p className="note">An admin approves bookings; you will get a notification. Only approved slots let you tap in the zone.</p>
      <div className="actions">
        <button className="btn p big" onClick={() => onConfirm(end)}>Book {hm}–{end}</button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

function LeaveSheet({ today, already, onClose, onConfirm }: { today: string; already: string | null; onClose: () => void; onConfirm: (d: string) => void }) {
  const [d, setD] = useState(addDays(today, 1))
  return (
    <Sheet title="Mark leave" sub="whole day" onClose={onClose}>
      <div className="field"><label htmlFor="leave-date">Date</label><input id="leave-date" type="date" min={today} value={d} onChange={e => setD(e.target.value)} /></div>
      <p className="note">Your zone bookings for that day stay as they are — cancel them separately. The roster shows the gap so an admin can plan cover.{already ? ' You are already marked on leave for the selected day.' : ''}</p>
      <div className="actions">
        <button className="btn p" onClick={() => onConfirm(d)}>Mark {fmtDayShort(d)} as leave</button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

