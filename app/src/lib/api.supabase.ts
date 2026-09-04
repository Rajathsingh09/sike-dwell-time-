// SIKE — Supabase implementation of the Api. Every write on the floor is one RPC: apply_tap.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Api, BookSlotInput } from './api'
import {
  RuleError, type BatchMetricsRow, type DemoRow, type EngagingRow, type OnNowRow, type Profile,
  type QueueRow, type Settings, type SlotRow, type SlotStatus, type Tap, type TapResult, type UnheldCell, type Zone, type ZoneDailyRow
} from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

function must<T>(data: T | null, error: { message: string } | null): T {
  if (error) {
    if (error.message.startsWith('SIKE:')) throw new RuleError(error.message)
    throw new Error(error.message)
  }
  return data as T
}

/** Error text Supabase puts in the URL hash when the sign-up trigger refuses the account. */
function readAuthErrorFromUrl(): string | null {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const search = new URLSearchParams(window.location.search)
  const desc = hash.get('error_description') ?? search.get('error_description')
  if (!desc) return null
  history.replaceState(null, '', window.location.pathname)
  if (/Database error saving new user/i.test(desc) || /Foundation/i.test(desc)) {
    return 'Use your Foundation Google account (@paramfoundation.org or @paraminnovation.org).'
  }
  return desc
}

export function createSupabaseApi(): Api {
  if (!url || !anon) {
    throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (see app/.env.example)')
  }
  const sb: SupabaseClient = createClient(url, anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  })
  let pendingError: string | null = readAuthErrorFromUrl()

  const settingsCache: { value: Settings | null } = { value: null }

  const api: Api = {
    mode: 'supabase',

    async getAuth() {
      const { data } = await sb.auth.getSession()
      const s = data.session
      const err = pendingError; pendingError = null
      return { userId: s?.user.id ?? null, email: s?.user.email ?? null, error: err }
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_evt, session) => {
        cb({ userId: session?.user.id ?? null, email: session?.user.email ?? null, error: null })
      })
      return () => data.subscription.unsubscribe()
    },
    async signInWithGoogle() {
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + '/',
          queryParams: { hd: 'paramfoundation.org', prompt: 'select_account' }
        }
      })
      if (error) throw error
    },
    async signOut() { await sb.auth.signOut() },
    async getProfile() {
      const { data: s } = await sb.auth.getSession()
      if (!s.session) return null
      const { data, error } = await sb.from('profiles').select('*').eq('id', s.session.user.id).maybeSingle()
      if (error) throw error
      return (data as Profile | null)
    },

    async getSettings() {
      if (settingsCache.value) return settingsCache.value
      const { data, error } = await sb.from('app_settings').select('key,value')
      const rows = must(data, error) as { key: string; value: unknown }[]
      const obj = Object.fromEntries(rows.map(r => [r.key, r.value])) as unknown as Settings
      settingsCache.value = obj
      return obj
    },
    async updateSetting(key, value) {
      const { error } = await sb.from('app_settings').upsert({ key, value, updated_at: new Date().toISOString() })
      must(null, error)
      settingsCache.value = null
      if (key === 'close_time') await sb.rpc('reschedule_eod_close')
    },
    async getZones() {
      const { data, error } = await sb.from('zones').select('id,code,name,position').order('position')
      return must(data, error) as Zone[]
    },
    async getProfiles() {
      const { data, error } = await sb.from('profiles').select('*').order('full_name')
      return must(data, error) as Profile[]
    },

    async getOnNow() {
      const { data, error } = await sb.from('v_on_now').select('*')
      return must(data, error) as OnNowRow[]
    },
    async getSlots(fromDate, toDate) {
      const { data, error } = await sb.from('v_slots').select('*')
        .gte('service_date', fromDate).lte('service_date', toDate).order('starts_at')
      return must(data, error) as SlotRow[]
    },
    async bookSlot(input: BookSlotInput) {
      const { error } = await sb.from('slots').insert({
        kind: input.kind, zone_id: input.zone_id, profile_id: input.profile_id,
        starts_at: input.starts_at, ends_at: input.ends_at,
        status: input.status ?? 'pending', is_cover: input.is_cover ?? false, note: input.note ?? null
      })
      must(null, error)
    },
    async setSlotStatus(id, status: SlotStatus) {
      const { error } = await sb.from('slots').update({ status }).eq('id', id)
      must(null, error)
    },
    async deleteSlot(id) {
      const { error } = await sb.from('slots').delete().eq('id', id)
      must(null, error)
    },
    async getUnheld(date) {
      const { data, error } = await sb.rpc('unheld_cells', { p_date: date })
      return must(data, error) as UnheldCell[]
    },

    async getQueue(zoneId) {
      const { data, error } = await sb.from('v_zone_queue').select('*').eq('zone_id', zoneId)
      return must(data, error) as QueueRow[]
    },
    async getEngaging(zoneId) {
      const { data, error } = await sb.from('v_engaging').select('*').eq('zone_id', zoneId)
      return must(data, error) as EngagingRow[]
    },
    async applyTap(tap: Tap) {
      const { data, error } = await sb.rpc('apply_tap', {
        p_tap_id: tap.tap_id, p_action: tap.action,
        p_zone_id: tap.zone_id ?? null, p_batch_id: tap.batch_id ?? null,
        p_count: tap.count ?? null, p_age_band: tap.age_band ?? null,
        p_client_ts: tap.client_ts, p_demo_id: tap.demo_id ?? null
      })
      return must(data, error) as TapResult
    },

    async getDemos(date) {
      const { data, error } = await sb.from('v_demo_metrics').select('*').eq('service_date', date).order('scheduled_at')
      return must(data, error) as DemoRow[]
    },
    async createTodaysDemos() {
      const { data, error } = await sb.rpc('create_todays_demos')
      return must(data, error) as number
    },

    async getZoneDaily(date) {
      const { data, error } = await sb.from('v_zone_daily').select('*').eq('service_date', date).order('position')
      return must(data, error) as ZoneDailyRow[]
    },
    async getBatchMetrics(date) {
      const { data, error } = await sb.from('v_batch_metrics').select('*').eq('service_date', date).order('created_at')
      return must(data, error) as BatchMetricsRow[]
    },

    async updateBatchStatus(id, status, reason) {
      const { error } = await sb.from('batches').update({ status, closed_reason: reason ?? null }).eq('id', id)
      must(null, error)
    },
    async deleteBatch(id) {
      const { error } = await sb.from('batches').delete().eq('id', id)
      must(null, error)
    },
    async getOrphanDepartures(date) {
      const { data, error } = await sb.from('demo_departures')
        .select('id,n,at,legs!inner(zone_id,batches!inner(code,service_date),zones:zone_id(name))')
        .is('demo_id', null).eq('legs.batches.service_date', date)
      const rows = must(data, error) as unknown as Array<{ id: string; n: number; at: string; legs: { batches: { code: string }; zones: { name: string } } }>
      return rows.map(r => ({ id: r.id, n: r.n, at: r.at, code: r.legs.batches.code, zone: r.legs.zones?.name ?? '' }))
    },
    async reassignDeparture(id, demoId) {
      const { error } = await sb.from('demo_departures').update({ demo_id: demoId }).eq('id', id)
      must(null, error)
    },

    async savePushSubscription(sub, userAgent) {
      const { data: s } = await sb.auth.getSession()
      if (!s.session || !sub.endpoint || !sub.keys) return
      const { error } = await sb.from('push_subscriptions').upsert({
        profile_id: s.session.user.id, endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh, auth: sub.keys.auth, user_agent: userAgent, last_seen_at: new Date().toISOString()
      }, { onConflict: 'endpoint' })
      must(null, error)
    },
    async deletePushSubscription(endpoint) {
      await sb.from('push_subscriptions').delete().eq('endpoint', endpoint)
    },

    subscribe(tables, cb) {
      const ch = sb.channel('sike-' + tables.join('-') + '-' + Math.random().toString(36).slice(2))
      for (const t of tables) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => cb())
      }
      ch.subscribe()
      return () => { sb.removeChannel(ch) }
    }
  }
  return api
}
