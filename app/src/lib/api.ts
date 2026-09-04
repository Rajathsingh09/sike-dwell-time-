// SIKE — the one data interface the screens talk to.
// Two implementations: api.supabase.ts (real) and api.mock.ts (in-memory, for training and screenshots).

import type {
  BatchMetricsRow, DemoRow, EngagingRow, OnNowRow, OrphanDeparture, Profile, QueueRow, Settings, SlotKind,
  SlotRow, SlotStatus, Tap, TapResult, UnheldCell, Zone, ZoneDailyRow
} from './types'

export interface AuthState {
  userId: string | null
  email: string | null
  /** set when the sign-in failed at the gate (non-Foundation account) */
  error: string | null
}

export interface BookSlotInput {
  kind: SlotKind
  zone_id: number | null
  profile_id: string
  starts_at: string
  ends_at: string
  status?: SlotStatus       // admins may create approved slots directly
  is_cover?: boolean
  note?: string | null
}

export interface Api {
  readonly mode: 'supabase' | 'mock'

  // ---- auth
  getAuth(): Promise<AuthState>
  onAuthChange(cb: (a: AuthState) => void): () => void
  signInWithGoogle(): Promise<void>
  signOut(): Promise<void>
  getProfile(): Promise<Profile | null>

  // ---- reference
  getSettings(): Promise<Settings>
  updateSetting(key: keyof Settings, value: unknown): Promise<void>
  getZones(): Promise<Zone[]>
  getProfiles(): Promise<Profile[]>

  // ---- roster
  getOnNow(): Promise<OnNowRow[]>
  getSlots(fromDate: string, toDate: string): Promise<SlotRow[]>
  bookSlot(input: BookSlotInput): Promise<void>
  setSlotStatus(id: string, status: SlotStatus): Promise<void>
  deleteSlot(id: string): Promise<void>
  getUnheld(date: string): Promise<UnheldCell[]>

  // ---- floor
  getQueue(zoneId: number): Promise<QueueRow[]>
  getEngaging(zoneId: number): Promise<EngagingRow[]>
  applyTap(tap: Tap): Promise<TapResult>

  // ---- demos
  getDemos(date: string): Promise<DemoRow[]>
  createTodaysDemos(): Promise<number>

  // ---- metrics
  getZoneDaily(date: string): Promise<ZoneDailyRow[]>
  getBatchMetrics(date: string): Promise<BatchMetricsRow[]>

  // ---- admin
  updateBatchStatus(id: string, status: 'incomplete' | 'active', reason?: string): Promise<void>
  deleteBatch(id: string): Promise<void>
  getOrphanDepartures(date: string): Promise<OrphanDeparture[]>
  reassignDeparture(id: string, demoId: string): Promise<void>

  // ---- push
  savePushSubscription(sub: PushSubscriptionJSON, userAgent: string): Promise<void>
  deletePushSubscription(endpoint: string): Promise<void>

  // ---- realtime: call cb whenever any of these tables change; returns unsubscribe
  subscribe(tables: string[], cb: () => void): () => void
}

let instance: Api | null = null

export async function getApi(): Promise<Api> {
  if (instance) return instance
  if (import.meta.env.VITE_MOCK === '1') {
    const { createMockApi } = await import('./api.mock')
    instance = createMockApi()
  } else {
    const { createSupabaseApi } = await import('./api.supabase')
    instance = createSupabaseApi()
  }
  return instance
}
