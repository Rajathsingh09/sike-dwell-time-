// SIKE — in-memory mock of the Api. Used with VITE_MOCK=1 for training and screenshots.
// Mirrors apply_tap R1–R11 closely enough to click through every screen; it is not the source of truth.
// Switch the signed-in person with ?as=a|b|c|d|e|admin (default: c, who holds Zone 2 now).

import type { Api, AuthState, BookSlotInput } from './api'
import {
  RuleError, type BatchMetricsRow, type DemoRow, type EngagingRow, type OnNowRow, type OrphanDeparture, type Profile,
  type QueueRow, type Settings, type SlotRow, type SlotStatus, type Tap, type TapResult, type UnheldCell, type Zone, type ZoneDailyRow
} from './types'
import { addDays, gridStarts, isoDow, localToDate, serviceDate, uuid } from './time'

interface Slot { id: string; kind: SlotRow['kind']; zone_id: number | null; profile_id: string; starts_at: Date; ends_at: Date; status: SlotStatus; is_cover: boolean; note: string | null; approved_by: string | null }
interface Batch { id: string; code: string; service_date: string; seq: number; age_band: string; initial_count: number; status: 'active' | 'complete' | 'incomplete'; created_at: Date; completed_at: Date | null; closed_reason: string | null }
interface Leg { id: string; batch_id: string; zone_id: number; count_in: number; started_at: Date; done_at: Date | null; started_by: string; done_by: string | null }
interface Dep { id: string; leg_id: string; demo_id: string | null; n: number; at: Date; tapped_by: string }
interface Demo { id: string; service_date: string; scheduled_at: Date; host_id: string | null; started_at: Date | null; done_at: Date | null; host_headcount: number | null; status: DemoRow['status'] }
interface Ev { seq: number; tap_id: string; action: Tap['action']; batch_id: string | null; demo_id: string | null; profile_id: string; server_ts: Date; result: TapResult; undone: boolean }

const iv = (sec: number | null) => sec == null ? null : `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
const secs = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 1000

export function createMockApi(): Api {
  const today = serviceDate()
  const L = (t: string, d = today) => localToDate(d, t)

  const settings: Settings = {
    site: 'whitefield', site_label: 'PARSEC Whitefield', timezone: 'Asia/Kolkata',
    open_time: '09:00', close_time: '20:00', closed_isodows: [1], slot_minutes: 60, booking_horizon_days: 3,
    undo_seconds: 60, skew_minutes: 10, departure_window_minutes: 30, reminder_minutes: 5, headcount_max: 200,
    age_bands: ['under 10', '10–15', '16–25', 'adults', 'mixed'],
    demo_times_weekday: ['11:00', '14:00', '17:00'], demo_times_weekend: ['10:30', '12:00', '14:00', '16:00', '18:00'],
    demo_minutes: 30, allowed_domains: ['paramfoundation.org', 'paraminnovation.org'], admin_emails: ['admin@paramfoundation.org']
  }
  const zones: Zone[] = [
    { id: 0, code: 'intro', name: 'Intro', position: 0 }, { id: 1, code: 'z1', name: 'Zone 1', position: 1 },
    { id: 2, code: 'z2', name: 'Zone 2', position: 2 }, { id: 3, code: 'z3', name: 'Zone 3', position: 3 }, { id: 4, code: 'z4', name: 'Zone 4', position: 4 }
  ]
  const people: Profile[] = [
    { id: 'u-admin', email: 'admin@paramfoundation.org', full_name: 'Admin', avatar_url: null, role: 'admin' },
    { id: 'u-a', email: 'a@paramfoundation.org', full_name: 'Facilitator A', avatar_url: null, role: 'facilitator' },
    { id: 'u-b', email: 'b@paramfoundation.org', full_name: 'Facilitator B', avatar_url: null, role: 'facilitator' },
    { id: 'u-c', email: 'c@paraminnovation.org', full_name: 'Facilitator C', avatar_url: null, role: 'facilitator' },
    { id: 'u-d', email: 'd@paramfoundation.org', full_name: 'Facilitator D', avatar_url: null, role: 'facilitator' },
    { id: 'u-e', email: 'e@paramfoundation.org', full_name: 'Facilitator E', avatar_url: null, role: 'facilitator' }
  ]
  const asParam = new URLSearchParams(location.search).get('as') ?? 'c'
  let me: Profile | null = people.find(p => p.id === 'u-' + asParam) ?? people[3]
  let signedIn = new URLSearchParams(location.search).get('signedout') == null

  // roster example from the design (§4.3), plus whole-day slots for the example team so taps work at any hour
  const slots: Slot[] = []
  const addSlot = (kind: Slot['kind'], zone_id: number | null, who: string, s: string, e: string, status: SlotStatus = 'approved', d = today) =>
    slots.push({ id: uuid(), kind, zone_id, profile_id: 'u-' + who, starts_at: L(s, d), ends_at: L(e, d), status, is_cover: false, note: null, approved_by: status === 'approved' ? 'u-admin' : null })
  const rota: Array<[number, string, string, string]> = [
    [0, 'a', '09:00', '12:00'], [0, 'b', '12:00', '15:00'], [0, 'c', '15:00', '18:00'], [0, 'a', '18:00', '20:00'],
    [1, 'b', '09:00', '12:00'], [1, 'c', '12:00', '15:00'], [1, 'd', '15:00', '18:00'], [1, 'b', '18:00', '20:00'],
    [2, 'c', '09:00', '12:00'], [2, 'd', '12:00', '15:00'], [2, 'a', '15:00', '18:00'],
    [3, 'd', '09:00', '12:00'], [3, 'a', '12:00', '15:00'], [3, 'b', '15:00', '18:00'], [3, 'd', '18:00', '20:00']
  ]
  for (const [z, w, s, e] of rota) addSlot('zone', z, w, s, e)
  addSlot('zone', 2, 'c', '18:00', '20:00', 'pending')
  addSlot('leave', null, 'e', '00:00', '23:59')
  addSlot('break', null, 'd', '13:00', '13:30')
  addSlot('demo_host', null, 'c', '11:00', '11:30'); addSlot('demo_host', null, 'd', '14:00', '14:30'); addSlot('demo_host', null, 'b', '17:00', '17:30')
  // "always on" slots so the mock is tappable whatever the clock says
  addSlot('zone', 0, 'a', '00:00', '23:59'); addSlot('zone', 1, 'b', '00:00', '23:59'); addSlot('zone', 2, 'c', '00:00', '23:59'); addSlot('zone', 3, 'd', '00:00', '23:59')
  addSlot('demo_host', null, 'c', '00:00', '23:59')
  // tomorrow: partial roster to show day tabs
  for (const [z, w, s, e] of rota.slice(0, 8)) addSlot('zone', z, w, s, e, 'approved', addDays(today, 1))

  const batches: Batch[] = []
  const legs: Leg[] = []
  const deps: Dep[] = []
  const demos: Demo[] = []
  const events: Ev[] = []
  let evSeq = 0
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(cb => cb())

  const zoneById = (id: number) => zones.find(z => z.id === id)!
  const effective = (leg: Leg) => leg.count_in - deps.filter(d => d.leg_id === leg.id).reduce((a, d) => a + d.n, 0)
  const holdersAt = (zoneId: number, at: Date): Array<{ profile_id: string; via: string }> => {
    let z = zoneId
    for (;;) {
      const onBreak = (pid: string) => slots.some(s => s.kind === 'break' && s.status === 'approved' && s.profile_id === pid && s.starts_at <= at && s.ends_at > at)
      const found = [...new Set(slots.filter(s => s.kind === 'zone' && s.zone_id === z && s.status === 'approved' && s.starts_at <= at && s.ends_at > at && !onBreak(s.profile_id)).map(s => s.profile_id))]
      if (found.length) return found.map(p => ({ profile_id: p, via: z === zoneId ? 'slot' : `cover:${z}` }))
      const pos = zoneById(z).position
      if (pos === 0) break
      z = zones.find(x => x.position === pos - 1)!.id
    }
    return people.filter(p => p.role === 'admin').map(p => ({ profile_id: p.id, via: 'admin' }))
  }
  const canTap = (zoneId: number) => me?.role === 'admin' || holdersAt(zoneId, new Date()).some(h => h.profile_id === me?.id)
  const canHost = () => me?.role === 'admin' || slots.some(s => s.kind === 'demo_host' && s.status === 'approved' && s.profile_id === me?.id && s.starts_at <= new Date() && s.ends_at > new Date())
  const nextCode = (d: string) => {
    const seq = batches.filter(b => b.service_date === d).reduce((m, b) => Math.max(m, b.seq), 0) + 1
    const [y, m, dd] = d.split('-').map(Number)
    const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][m - 1]
    void y
    return { seq, code: `${String(dd).padStart(2, '0')}${mon}-${String(seq).padStart(2, '0')}` }
  }
  const resolveDemo = (at: Date) => demos.filter(d => d.service_date === serviceDate(at) && d.status !== 'incomplete'
    && at >= new Date(d.scheduled_at.getTime() - settings.departure_window_minutes * 60000) && (!d.done_at || at <= d.done_at))
    .sort((a, b) => b.scheduled_at.getTime() - a.scheduled_at.getTime())[0]?.id ?? null
  const ensureDemos = (d: string) => {
    const dow = isoDow(d)
    if (settings.closed_isodows.includes(dow)) return 0
    const times = dow >= 6 ? settings.demo_times_weekend : settings.demo_times_weekday
    let n = 0
    for (const t of times) {
      if (!demos.some(x => x.service_date === d && x.scheduled_at.getTime() === L(t, d).getTime())) {
        demos.push({ id: uuid(), service_date: d, scheduled_at: L(t, d), host_id: null, started_at: null, done_at: null, host_headcount: null, status: 'planned' }); n++
      }
    }
    return n
  }
  ensureDemos(today)

  // seed: the worked example batch already complete, one batch engaging in Zone 2, one in transit to Zone 2, one engaging in Zone 1
  const seed = () => {
    const mk = (code: string, count: number, band: string, seq: number, created: string) => {
      const b: Batch = { id: uuid(), code, service_date: today, seq, age_band: band, initial_count: count, status: 'active', created_at: L(created), completed_at: null, closed_reason: null }
      batches.push(b); return b
    }
    const leg = (b: Batch, z: number, count: number, s: string, e: string | null, by: string) => {
      const l: Leg = { id: uuid(), batch_id: b.id, zone_id: z, count_in: count, started_at: L(s), done_at: e ? L(e) : null, started_by: by, done_by: e ? by : null }
      legs.push(l); return l
    }
    const b1 = mk('WORKED-07', 24, '10–15', 1, '10:02:10')
    leg(b1, 0, 24, '10:02:10', '10:10:40', 'u-a'); leg(b1, 1, 24, '10:11:35', '10:23:05', 'u-b')
    const l2 = leg(b1, 2, 22, '10:24:20', '10:33:50', 'u-c'); leg(b1, 3, 10, '10:34:30', '10:46:15', 'u-d'); leg(b1, 4, 10, '10:47:25', '10:58:05', 'u-admin')
    b1.status = 'complete'; b1.completed_at = L('10:58:05')
    const demo11 = demos.find(d => d.scheduled_at.getTime() === L('11:00').getTime())
    deps.push({ id: uuid(), leg_id: l2.id, demo_id: demo11?.id ?? null, n: 12, at: L('10:31:00'), tapped_by: 'u-c' })
    if (demo11) { demo11.status = 'done'; demo11.started_at = L('11:00:00'); demo11.done_at = L('11:24:00'); demo11.host_id = 'u-c'; demo11.host_headcount = 30 }
    const now = Date.now()
    const b2 = mk(nextCode(today).code, 24, '10–15', 2, '09:00'); b2.created_at = new Date(now - 30 * 60000)
    legs.push({ id: uuid(), batch_id: b2.id, zone_id: 0, count_in: 24, started_at: new Date(now - 30 * 60000), done_at: new Date(now - 21 * 60000), started_by: 'u-a', done_by: 'u-a' })
    legs.push({ id: uuid(), batch_id: b2.id, zone_id: 1, count_in: 24, started_at: new Date(now - 20 * 60000), done_at: new Date(now - 9.5 * 60000), started_by: 'u-b', done_by: 'u-b' })
    legs.push({ id: uuid(), batch_id: b2.id, zone_id: 2, count_in: 24, started_at: new Date(now - 8.7 * 60000), done_at: null, started_by: 'u-c', done_by: null })
    const b3 = mk(nextCode(today).code, 18, '10–15', 3, '09:10'); b3.created_at = new Date(now - 22 * 60000)
    legs.push({ id: uuid(), batch_id: b3.id, zone_id: 0, count_in: 18, started_at: new Date(now - 22 * 60000), done_at: new Date(now - 14 * 60000), started_by: 'u-a', done_by: 'u-a' })
    legs.push({ id: uuid(), batch_id: b3.id, zone_id: 1, count_in: 18, started_at: new Date(now - 13 * 60000), done_at: new Date(now - 72 * 1000), started_by: 'u-b', done_by: 'u-b' })
    const b4 = mk(nextCode(today).code, 30, 'adults', 4, '09:20'); b4.created_at = new Date(now - 12 * 60000)
    legs.push({ id: uuid(), batch_id: b4.id, zone_id: 0, count_in: 30, started_at: new Date(now - 12 * 60000), done_at: new Date(now - 5 * 60000), started_by: 'u-a', done_by: 'u-a' })
    legs.push({ id: uuid(), batch_id: b4.id, zone_id: 1, count_in: 30, started_at: new Date(now - 4 * 60000 - 5000), done_at: null, started_by: 'u-b', done_by: null })
  }
  seed()

  const rule = (msg: string): never => { throw new RuleError('SIKE: ' + msg) }

  const applyTap = (tap: Tap): TapResult => {
    if (!me || !signedIn) rule('not signed in')
    const prev = events.find(e => e.tap_id === tap.tap_id)
    if (prev) return { ...prev.result, replayed: true }
    const nowTs = new Date()
    const ts0 = new Date(tap.client_ts)
    const skew = Math.abs(secs(ts0, nowTs)) > settings.skew_minutes * 60
    let ts = skew ? nowTs : ts0
    let result: TapResult = {}
    let batchId = tap.batch_id ?? null
    let demoId = tap.demo_id ?? null
    const maxPos = 4

    switch (tap.action) {
      case 'start': {
        const z = zoneById(tap.zone_id!)
        if (!canTap(z.id)) rule(`you do not hold ${z.name} right now`)
        let b: Batch; let count: number
        if (z.position === 0) {
          if (!tap.count || tap.count < 1 || tap.count > settings.headcount_max) rule(`head-count must be between 1 and ${settings.headcount_max}`)
          if (!tap.age_band || !settings.age_bands.includes(tap.age_band)) rule('choose an age band')
          const { seq, code } = nextCode(serviceDate(ts))
          b = { id: uuid(), code, service_date: serviceDate(ts), seq, age_band: tap.age_band!, initial_count: tap.count!, status: 'active', created_at: ts, completed_at: null, closed_reason: null }
          batches.push(b); count = tap.count!
        } else {
          b = batches.find(x => x.id === tap.batch_id) ?? rule('unknown batch')
          if (b.status !== 'active') rule(`batch ${b.code} was closed (${b.status})`)
          if (legs.some(l => l.batch_id === b.id && l.zone_id === z.id)) rule(`batch ${b.code} already started here`)
          const prevZone = zones.find(x => x.position === z.position - 1)!
          const pl = legs.find(l => l.batch_id === b.id && l.zone_id === prevZone.id)
          if (!pl || !pl.done_at) rule(`${prevZone.name} has not tapped Done for batch ${b.code}`)
          count = tap.count ?? effective(pl!)
          if (count < 1 || count > settings.headcount_max) rule(`head-count must be between 1 and ${settings.headcount_max}`)
        }
        const leg: Leg = { id: uuid(), batch_id: b.id, zone_id: z.id, count_in: count, started_at: ts, done_at: null, started_by: me!.id, done_by: null }
        legs.push(leg)
        batchId = b.id
        result = { batch_id: b.id, code: b.code, leg_id: leg.id, zone_id: z.id, count, at: ts.toISOString() }
        break
      }
      case 'done': {
        const z = zoneById(tap.zone_id!)
        if (!canTap(z.id)) rule(`you do not hold ${z.name} right now`)
        const b = batches.find(x => x.id === tap.batch_id) ?? rule('unknown batch')
        if (b.status !== 'active') rule(`batch ${b.code} was closed (${b.status})`)
        const leg = legs.find(l => l.batch_id === b.id && l.zone_id === z.id) ?? rule(`batch ${b.code} has not started in ${z.name}`)
        if (leg.done_at) rule(`batch ${b.code} is already done here`)
        if (ts < leg.started_at) ts = leg.started_at
        leg.done_at = ts; leg.done_by = me!.id
        if (z.position === maxPos) { b.status = 'complete'; b.completed_at = ts }
        result = { batch_id: b.id, code: b.code, leg_id: leg.id, zone_id: z.id, at: ts.toISOString(), complete: z.position === maxPos }
        break
      }
      case 'to_demo': {
        const z = zoneById(tap.zone_id!)
        if (!canTap(z.id)) rule('you do not hold this zone right now')
        const b = batches.find(x => x.id === tap.batch_id) ?? rule('unknown batch')
        const leg = legs.find(l => l.batch_id === b.id && l.zone_id === z.id && !l.done_at) ?? rule(`batch ${b.code} is not engaging in this zone`)
        const eff = effective(leg)
        if (!tap.count || tap.count < 1 || tap.count > eff) rule(`number leaving must be between 1 and ${eff}`)
        const dep: Dep = { id: uuid(), leg_id: leg.id, demo_id: tap.demo_id ?? resolveDemo(ts), n: tap.count!, at: ts, tapped_by: me!.id }
        deps.push(dep)
        result = { batch_id: b.id, code: b.code, leg_id: leg.id, departure_id: dep.id, demo_id: dep.demo_id ?? undefined, n: tap.count, effective: effective(leg), at: ts.toISOString() }
        break
      }
      case 'demo_start': {
        if (!canHost()) rule('you are not the demo host right now')
        const d = (tap.demo_id ? demos.find(x => x.id === tap.demo_id) : demos.filter(x => x.service_date === serviceDate(ts) && x.status === 'planned')
          .sort((a, b) => Math.abs(secs(a.scheduled_at, ts)) - Math.abs(secs(b.scheduled_at, ts)))[0]) ?? rule('no planned demo to start')
        if (d.status !== 'planned') rule(`demo is ${d.status}`)
        d.started_at = ts; d.host_id = me!.id; d.status = 'running'
        demoId = d.id
        result = { demo_id: d.id, scheduled_at: d.scheduled_at.toISOString(), at: ts.toISOString() }
        break
      }
      case 'demo_done': {
        if (!canHost()) rule('you are not the demo host right now')
        const d = (tap.demo_id ? demos.find(x => x.id === tap.demo_id) : demos.find(x => x.service_date === serviceDate(ts) && x.status === 'running')) ?? rule('no running demo to finish')
        if (d.status !== 'running') rule('no running demo to finish')
        if (d.started_at && ts < d.started_at) ts = d.started_at
        d.done_at = ts; d.status = 'done'; d.host_headcount = tap.count ?? d.host_headcount
        demoId = d.id
        result = { demo_id: d.id, at: ts.toISOString(), host_headcount: d.host_headcount, attendance: deps.filter(x => x.demo_id === d.id).reduce((a, x) => a + x.n, 0) }
        break
      }
      case 'undo': {
        const cand = [...events].reverse().find(e => e.profile_id === me!.id && !e.undone && e.action !== 'undo'
          && ((tap.batch_id && e.batch_id === tap.batch_id) || (tap.demo_id && e.demo_id === tap.demo_id) || (!tap.batch_id && !tap.demo_id)))
        if (!cand) return rule('nothing to undo')
        if (secs(cand.server_ts, nowTs) > settings.undo_seconds) rule(`the ${settings.undo_seconds} second Undo window has passed`)
        if (cand.batch_id && events.some(e => e.batch_id === cand.batch_id && !e.undone && e.action !== 'undo' && e.seq > cand.seq)) rule('cannot undo — the batch has moved on')
        let undoBatch = cand.batch_id
        if (cand.action === 'start') {
          const leg = legs.find(l => l.id === cand.result.leg_id)
          if (leg) {
            if (zoneById(leg.zone_id).position === 0) {
              for (let i = legs.length - 1; i >= 0; i--) if (legs[i].batch_id === leg.batch_id) legs.splice(i, 1)
              const bi = batches.findIndex(b => b.id === leg.batch_id); if (bi >= 0) batches.splice(bi, 1)
              undoBatch = null
            } else legs.splice(legs.indexOf(leg), 1)
          }
        } else if (cand.action === 'done') {
          const leg = legs.find(l => l.id === cand.result.leg_id); if (leg) { leg.done_at = null; leg.done_by = null }
          const b = batches.find(x => x.id === cand.batch_id); if (b && b.status === 'complete') { b.status = 'active'; b.completed_at = null }
        } else if (cand.action === 'to_demo') {
          const i = deps.findIndex(d => d.id === cand.result.departure_id); if (i >= 0) deps.splice(i, 1)
        } else if (cand.action === 'demo_start') {
          const d = demos.find(x => x.id === cand.demo_id); if (d && d.status === 'running') { d.status = 'planned'; d.started_at = null; d.host_id = null }
        } else if (cand.action === 'demo_done') {
          const d = demos.find(x => x.id === cand.demo_id); if (d && d.status === 'done') { d.status = 'running'; d.done_at = null; d.host_headcount = null }
        }
        cand.undone = true
        batchId = undoBatch; demoId = cand.demo_id
        result = { undone_action: cand.action, code: cand.result.code, batch_id: undoBatch ?? undefined, demo_id: cand.demo_id ?? undefined, at: ts.toISOString() }
        break
      }
    }
    events.push({ seq: ++evSeq, tap_id: tap.tap_id, action: tap.action, batch_id: batchId, demo_id: demoId, profile_id: me!.id, server_ts: new Date(), result, undone: false })
    return { ...result, skew }
  }

  const delay = <T,>(v: T, ms = 120) => new Promise<T>(r => setTimeout(() => r(v), ms))
  const slotRow = (s: Slot): SlotRow => {
    const z = s.zone_id != null ? zoneById(s.zone_id) : null
    const p = people.find(x => x.id === s.profile_id)!
    return { id: s.id, kind: s.kind, zone_id: s.zone_id, zone: z?.name ?? null, position: z?.position ?? null, profile_id: s.profile_id, full_name: p.full_name, avatar_url: null,
      starts_at: s.starts_at.toISOString(), ends_at: s.ends_at.toISOString(), status: s.status, is_cover: s.is_cover, note: s.note, service_date: serviceDate(s.starts_at), approved_by_name: s.approved_by ? 'Admin' : null }
  }
  const legRows = (batchId: string) => legs.filter(l => l.batch_id === batchId).sort((a, b) => a.zone_id - b.zone_id)

  return {
    mode: 'mock',
    async getAuth(): Promise<AuthState> { return delay({ userId: signedIn ? me?.id ?? null : null, email: signedIn ? me?.email ?? null : null, error: null }) },
    onAuthChange() { return () => {} },
    async signInWithGoogle() { signedIn = true; me = me ?? people[3]; notify(); location.href = location.pathname },
    async signOut() { signedIn = false; notify() },
    async getProfile() { return delay(signedIn ? me : null) },
    async getSettings() { return delay({ ...settings }) },
    async updateSetting(key, value) { (settings as unknown as Record<string, unknown>)[key] = value; notify() },
    async getZones() { return delay(zones) },
    async getProfiles() { return delay(people) },
    async getOnNow(): Promise<OnNowRow[]> {
      const now = new Date()
      const rows: OnNowRow[] = []
      for (const z of zones) for (const h of holdersAt(z.id, now)) {
        const p = people.find(x => x.id === h.profile_id)!
        rows.push({ zone_id: z.id, zone: z.name, position: z.position, profile_id: p.id, full_name: p.full_name, avatar_url: null, via: h.via })
      }
      for (const s of slots.filter(s => s.kind === 'demo_host' && s.status === 'approved' && s.starts_at <= now && s.ends_at > now)) {
        const p = people.find(x => x.id === s.profile_id)!
        if (!rows.some(r => r.zone_id == null && r.profile_id === p.id)) rows.push({ zone_id: null, zone: 'Demo host', position: 99, profile_id: p.id, full_name: p.full_name, avatar_url: null, via: 'slot' })
      }
      return delay(rows)
    },
    async getSlots(from, to) { return delay(slots.map(slotRow).filter(r => r.service_date >= from && r.service_date <= to)) },
    async bookSlot(input: BookSlotInput) {
      const admin = me?.role === 'admin'
      if (!admin && input.profile_id !== me?.id) rule('you can only book for yourself')
      const status: SlotStatus = admin ? (input.status ?? 'approved') : (input.kind === 'zone' || input.kind === 'demo_host' ? 'pending' : 'approved')
      if (!admin && (input.kind === 'zone' || input.kind === 'demo_host') && serviceDate(new Date(input.starts_at)) > addDays(today, settings.booking_horizon_days)) rule(`bookings open ${settings.booking_horizon_days} days ahead`)
      slots.push({ id: uuid(), kind: input.kind, zone_id: input.zone_id, profile_id: input.profile_id, starts_at: new Date(input.starts_at), ends_at: new Date(input.ends_at), status, is_cover: input.is_cover ?? false, note: input.note ?? null, approved_by: status === 'approved' ? 'u-admin' : null })
      notify()
    },
    async setSlotStatus(id, status) {
      const s = slots.find(x => x.id === id) ?? rule('unknown slot')
      if (me?.role !== 'admin' && status !== 'cancelled') rule('only an admin can approve or reject')
      s.status = status; if (status === 'approved') s.approved_by = me!.id; notify()
    },
    async deleteSlot(id) { const i = slots.findIndex(x => x.id === id); if (i >= 0) slots.splice(i, 1); notify() },
    async getUnheld(date): Promise<UnheldCell[]> {
      const out: UnheldCell[] = []
      for (const z of zones) for (const hm of gridStarts(settings.open_time, settings.close_time, settings.slot_minutes)) {
        const cs = L(hm, date), ce = new Date(cs.getTime() + settings.slot_minutes * 60000)
        if (!slots.some(s => s.kind === 'zone' && s.zone_id === z.id && s.status === 'approved' && s.starts_at < ce && s.ends_at > cs)) {
          const h = holdersAt(z.id, cs)[0]
          out.push({ zone_id: z.id, zone: z.name, cell_start: cs.toISOString(), cell_end: ce.toISOString(), covered_by: h?.profile_id ?? null, via: h?.via ?? null })
        }
      }
      return delay(out)
    },
    async getQueue(zoneId): Promise<QueueRow[]> {
      const nz = zoneById(zoneId); const pz = zones.find(z => z.position === nz.position - 1)
      if (!pz) return []
      const rows: QueueRow[] = []
      for (const pl of legs.filter(l => l.zone_id === pz.id)) {
        const b = batches.find(x => x.id === pl.batch_id)!
        if (b.status !== 'active' || legs.some(l => l.batch_id === b.id && l.zone_id === nz.id)) continue
        rows.push({ zone_id: nz.id, zone: nz.name, batch_id: b.id, code: b.code, age_band: b.age_band, prev_leg_id: pl.id, from_zone: pz.name,
          stage: pl.done_at ? 'in_transit' : 'engaging', started_at: pl.started_at.toISOString(), done_at: pl.done_at?.toISOString() ?? null,
          effective_count: effective(pl), since: (pl.done_at ?? pl.started_at).toISOString() })
      }
      return delay(rows.sort((a, b) => a.since.localeCompare(b.since)))
    },
    async getEngaging(zoneId): Promise<EngagingRow[]> {
      return delay(legs.filter(l => l.zone_id === zoneId && !l.done_at).map(l => {
        const b = batches.find(x => x.id === l.batch_id)!
        return { zone_id: zoneId, zone: zoneById(zoneId).name, batch_id: b.id, code: b.code, age_band: b.age_band, leg_id: l.id, count_in: l.count_in, effective_count: effective(l), started_at: l.started_at.toISOString(), started_by: l.started_by }
      }).filter(r => batches.find(b => b.id === r.batch_id)!.status === 'active').sort((a, b) => a.started_at.localeCompare(b.started_at)))
    },
    async applyTap(tap) { const r = applyTap(tap); notify(); return delay(r, 150) },
    async getDemos(date): Promise<DemoRow[]> {
      ensureDemos(date)
      return delay(demos.filter(d => d.service_date === date).sort((a, b) => a.scheduled_at.getTime() - b.scheduled_at.getTime()).map(d => {
        const ds = deps.filter(x => x.demo_id === d.id)
        const byZone: Record<string, number> = {}
        for (const x of ds) { const z = zoneById(legs.find(l => l.id === x.leg_id)!.zone_id).name; byZone[z] = (byZone[z] ?? 0) + x.n }
        return { id: d.id, service_date: d.service_date, scheduled_at: d.scheduled_at.toISOString(), host_id: d.host_id, status: d.status, started_at: d.started_at?.toISOString() ?? null, done_at: d.done_at?.toISOString() ?? null,
          duration: d.started_at && d.done_at ? iv(secs(d.started_at, d.done_at)) : null, attendance: ds.reduce((a, x) => a + x.n, 0), host_headcount: d.host_headcount, by_zone: ds.length ? byZone : null }
      }))
    },
    async createTodaysDemos() { const n = ensureDemos(today); notify(); return n },
    async getZoneDaily(date): Promise<ZoneDailyRow[]> {
      return delay(zones.map(z => {
        const ls = legs.filter(l => l.zone_id === z.id && l.done_at && batches.find(b => b.id === l.batch_id)!.status !== 'incomplete' && batches.find(b => b.id === l.batch_id)!.service_date === date)
        const toes = ls.map(l => secs(l.started_at, l.done_at!))
        const tots = ls.map(l => { const prev = legs.find(p => p.batch_id === l.batch_id && p.zone_id === zones.find(x => x.position === z.position - 1)?.id); return prev?.done_at ? secs(prev.done_at, l.started_at) : null }).filter((x): x is number => x != null)
        const avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null
        return { service_date: date, zone_id: z.id, zone: z.name, position: z.position, legs_done: ls.length, avg_toe: iv(avg(toes)), avg_tot_in: iv(avg(tots)), visitors_through: ls.reduce((a, l) => a + effective(l), 0) }
      }))
    },
    async getBatchMetrics(date): Promise<BatchMetricsRow[]> {
      return delay(batches.filter(b => b.service_date === date).map(b => {
        const ls = legRows(b.id)
        const toe = ls.filter(l => l.done_at).reduce((a, l) => a + secs(l.started_at, l.done_at!), 0)
        let tot = 0
        for (let i = 1; i < ls.length; i++) if (ls[i - 1].done_at) tot += secs(ls[i - 1].done_at!, ls[i].started_at)
        const last = ls.find(l => l.zone_id === 4)
        return { id: b.id, code: b.code, service_date: b.service_date, status: b.status, age_band: b.age_band, initial_count: b.initial_count, created_at: b.created_at.toISOString(), completed_at: b.completed_at?.toISOString() ?? null, closed_reason: b.closed_reason,
          legs: ls.length, sum_toe: ls.length ? iv(toe) : null, sum_tot: ls.length > 1 ? iv(tot) : null, total_dwell: last?.done_at && ls[0] ? iv(secs(ls[0].started_at, last.done_at)) : null,
          departed_to_demo: deps.filter(d => ls.some(l => l.id === d.leg_id)).reduce((a, d) => a + d.n, 0), clock_skew: false }
      }))
    },
    async updateBatchStatus(id, status, reason) { const b = batches.find(x => x.id === id); if (b) { b.status = status; b.closed_reason = reason ?? null } notify() },
    async deleteBatch(id) { const i = batches.findIndex(x => x.id === id); if (i >= 0) batches.splice(i, 1); for (let j = legs.length - 1; j >= 0; j--) if (legs[j].batch_id === id) legs.splice(j, 1); notify() },
    async getOrphanDepartures(date): Promise<OrphanDeparture[]> {
      return delay(deps.filter(d => !d.demo_id).map(d => { const l = legs.find(x => x.id === d.leg_id)!; const b = batches.find(x => x.id === l.batch_id)!; return { id: d.id, n: d.n, at: d.at.toISOString(), code: b.code, zone: zoneById(l.zone_id).name, service_date: b.service_date } })
        .filter(r => r.service_date === date).map(({ service_date: _s, ...r }) => r))
    },
    async reassignDeparture(id, demoId) { const d = deps.find(x => x.id === id); if (d) d.demo_id = demoId; notify() },
    async savePushSubscription() { /* no-op in mock */ },
    async deletePushSubscription() { /* no-op */ },
    subscribe(_tables, cb) { listeners.add(cb); return () => listeners.delete(cb) }
  }
}
