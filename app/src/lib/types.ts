// SIKE — shared types. Mirrors the tables and views in supabase/migrations.

export type Role = 'facilitator' | 'admin'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  avatar_url: string | null
  role: Role
}

export interface Zone {
  id: number
  code: string
  name: string
  position: number
}

export interface Settings {
  site: string
  site_label: string
  timezone: string
  open_time: string          // "09:00"
  close_time: string         // "20:00"
  closed_isodows: number[]   // [1] = Monday
  slot_minutes: number
  booking_horizon_days: number
  undo_seconds: number
  skew_minutes: number
  departure_window_minutes: number
  reminder_minutes: number
  headcount_max: number
  age_bands: string[]
  demo_times_weekday: string[]
  demo_times_weekend: string[]
  demo_minutes: number
  allowed_domains: string[]
  admin_emails: string[]
}

export type SlotKind = 'zone' | 'demo_host' | 'break' | 'leave'
export type SlotStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface SlotRow {
  id: string
  kind: SlotKind
  zone_id: number | null
  zone: string | null
  position: number | null
  profile_id: string
  full_name: string | null
  avatar_url: string | null
  starts_at: string
  ends_at: string
  status: SlotStatus
  is_cover: boolean
  note: string | null
  service_date: string
  approved_by_name: string | null
}

export interface OnNowRow {
  zone_id: number | null
  zone: string
  position: number
  profile_id: string
  full_name: string | null
  avatar_url: string | null
  via: string               // 'slot' | 'cover:<zone_id>' | 'admin'
}

export type BatchStatus = 'active' | 'complete' | 'incomplete'

export interface QueueRow {
  zone_id: number
  zone: string
  batch_id: string
  code: string
  age_band: string
  prev_leg_id: string
  from_zone: string
  stage: 'engaging' | 'in_transit'
  started_at: string
  done_at: string | null
  effective_count: number
  since: string
}

export interface EngagingRow {
  zone_id: number
  zone: string
  batch_id: string
  code: string
  age_band: string
  leg_id: string
  count_in: number
  effective_count: number
  started_at: string
  started_by: string | null
}

export interface ZoneDailyRow {
  service_date: string
  zone_id: number
  zone: string
  position: number
  legs_done: number
  avg_toe: string | null       // Postgres interval as text, e.g. "00:09:30"
  avg_tot_in: string | null
  visitors_through: number | null
}

export interface BatchMetricsRow {
  id: string
  code: string
  service_date: string
  status: BatchStatus
  age_band: string
  initial_count: number
  created_at: string
  completed_at: string | null
  closed_reason: string | null
  legs: number
  sum_toe: string | null
  sum_tot: string | null
  total_dwell: string | null
  departed_to_demo: number
  clock_skew: boolean | null
}

export type DemoStatus = 'planned' | 'running' | 'done' | 'incomplete'

export interface DemoRow {
  id: string
  service_date: string
  scheduled_at: string
  host_id: string | null
  status: DemoStatus
  started_at: string | null
  done_at: string | null
  duration: string | null
  attendance: number
  host_headcount: number | null
  by_zone: Record<string, number> | null
}

export type TapAction = 'start' | 'done' | 'undo' | 'to_demo' | 'demo_start' | 'demo_done'

export interface Tap {
  tap_id: string
  action: TapAction
  zone_id?: number | null
  batch_id?: string | null
  count?: number | null
  age_band?: string | null
  client_ts: string
  demo_id?: string | null
}

export interface TapResult {
  [k: string]: unknown
  batch_id?: string
  code?: string
  leg_id?: string
  replayed?: boolean
  skew?: boolean
  effective?: number
  demo_id?: string
  attendance?: number
}

export interface UnheldCell {
  zone_id: number
  zone: string
  cell_start: string
  cell_end: string
  covered_by: string | null
  via: string | null
}

export interface OrphanDeparture {
  id: string
  n: number
  at: string
  code: string
  zone: string
}

/** A business-rule refusal from apply_tap (message starts with "SIKE:") — not a network failure. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message.replace(/^SIKE:\s*/, ''))
    this.name = 'RuleError'
  }
}
