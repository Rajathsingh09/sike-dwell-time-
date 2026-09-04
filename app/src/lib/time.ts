// SIKE — time helpers. All display is in the site's timezone (Asia/Kolkata by default).

export const TZ = 'Asia/Kolkata'

const pad = (n: number) => String(n).padStart(2, '0')

/** Seconds → mm:ss, or h:mm:ss once past an hour (design §6). */
export function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}

/** Postgres interval text ("00:09:30", "1 day 02:00:00", "00:00:55.5") → seconds. */
export function intervalToSeconds(iv: string | null | undefined): number | null {
  if (!iv) return null
  let days = 0
  let rest = iv.trim()
  const d = rest.match(/^(-?\d+) days?\s*/)
  if (d) { days = parseInt(d[1], 10); rest = rest.slice(d[0].length) }
  const neg = rest.startsWith('-')
  if (neg) rest = rest.slice(1)
  const parts = rest.split(':').map(Number)
  if (parts.some(isNaN)) return null
  const [h = 0, m = 0, s = 0] = parts
  const total = days * 86400 + h * 3600 + m * 60 + s
  return neg ? -total : total
}

export function fmtInterval(iv: string | null | undefined, empty = '—'): string {
  const s = intervalToSeconds(iv)
  return s == null ? empty : fmtDuration(s)
}

export function secondsBetween(a: string | Date, b: string | Date = new Date()): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / 1000
}

/** "HH:MM" in site time */
export function fmtHM(ts: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(ts))
}

export function fmtHMS(ts: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: TZ }).format(new Date(ts))
}

/** "Wed 02 Sep" */
export function fmtDayShort(date: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: TZ }).format(toDate(date))
}

/** "02 Sep 2026" — Foundation format DD MMM YYYY */
export function fmtDate(date: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ }).format(toDate(date))
}

/** Service date (YYYY-MM-DD) of an instant, in site time. */
export function serviceDate(ts: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).formatToParts(ts)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}

/** ISO day of week 1 = Monday … 7 = Sunday for a YYYY-MM-DD date. */
export function isoDow(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return js === 0 ? 7 : js
}

/**
 * Local site wall-clock (date "YYYY-MM-DD", time "HH:MM[:SS]") → Date (UTC instant).
 * IST is a fixed +05:30 with no daylight saving, but this is written generally:
 * it computes the offset for that instant so a different site timezone still works.
 */
export function localToDate(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm, ss = 0] = time.split(':').map(Number)
  // first guess: treat as UTC, then correct by the zone offset at that instant
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm, ss))
  const offsetMin = tzOffsetMinutes(guess)
  return new Date(guess.getTime() - offsetMin * 60_000)
}

/** Offset of TZ from UTC in minutes at a given instant (+330 for IST). */
export function tzOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value)
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUTC - at.getTime()) / 60_000)
}

/** Hour labels between open and close, e.g. 09:00 … 19:00 for 09:00–20:00 with 60-min cells. */
export function gridStarts(open: string, close: string, slotMinutes: number): string[] {
  const [oh, om] = open.split(':').map(Number)
  const [ch, cm] = close.split(':').map(Number)
  const out: string[] = []
  for (let t = oh * 60 + om; t + slotMinutes <= ch * 60 + cm; t += slotMinutes) {
    out.push(`${pad(Math.floor(t / 60))}:${pad(t % 60)}`)
  }
  return out
}

export function addMinutesHM(hm: string, minutes: number): string {
  const [h, m] = hm.split(':').map(Number)
  const t = h * 60 + m + minutes
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`
}

function toDate(d: string | Date): Date {
  if (d instanceof Date) return d
  // a bare YYYY-MM-DD is a site-local calendar day; anchor at noon local so the formatter shows the right day
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? localToDate(d, '12:00') : new Date(d)
}

export function isoNow(): string {
  return new Date().toISOString()
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  // fallback (older WebViews)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
