// SIKE · Edge Function `notify` — sends Web Push for rows in notify_queue (design §5).
//
// Triggered two ways:
//   1. Database Webhook: INSERT on public.notify_queue → POST here with { type: 'INSERT', record: {...} }
//   2. Manual / scheduled drain: POST ?drain=1 with the service key → sends every unsent row (safety net)
//
// Secrets (supabase secrets set ...):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:… or https://…)
//   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by the platform.
//
// Push service answers: 404/410 → the subscription is dead, delete it (design §5.1); 429/5xx → retry twice.

import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3'

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@paramfoundation.org',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!
)

interface QueueRow { id: string; profile_id: string; kind: string; title: string; body: string; tag: string | null; data: Record<string, unknown> | null; sent_at: string | null }
interface Sub { id: string; endpoint: string; p256dh: string; auth: string }

async function sendRow(row: QueueRow): Promise<{ sent: number; dead: number; failed: number }> {
  const { data: subs, error } = await supabase.from('push_subscriptions').select('id,endpoint,p256dh,auth').eq('profile_id', row.profile_id)
  if (error) throw error
  let sent = 0, dead = 0, failed = 0
  const payload = JSON.stringify({ title: row.title, body: row.body, tag: row.tag ?? undefined, kind: row.kind, data: row.data ?? {} })
  for (const s of (subs ?? []) as Sub[]) {
    const ok = await pushWithRetry(s, payload)
    if (ok === 'sent') sent++
    else if (ok === 'dead') { dead++; await supabase.from('push_subscriptions').delete().eq('id', s.id) }
    else failed++
  }
  const err = failed ? `${failed} device(s) unreachable` : (subs?.length ? null : 'no subscriptions')
  await supabase.from('notify_queue').update({ sent_at: new Date().toISOString(), error: err }).eq('id', row.id)
  return { sent, dead, failed }
}

async function pushWithRetry(s: Sub, payload: string): Promise<'sent' | 'dead' | 'failed'> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 600, urgency: 'high' })
      return 'sent'
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode ?? 0
      if (status === 404 || status === 410) return 'dead'
      if (status === 429 || status >= 500) { await new Promise(r => setTimeout(r, 400 * (attempt + 1))); continue }
      console.error('push failed', status, (e as Error).message)
      return 'failed'
    }
  }
  return 'failed'
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  const url = new URL(req.url)

  // webhook payload from the database
  if (!url.searchParams.has('drain')) {
    const body = await req.json().catch(() => null) as { type?: string; record?: QueueRow } | null
    if (!body?.record || body.type !== 'INSERT') return Response.json({ ok: true, skipped: true })
    if (body.record.sent_at) return Response.json({ ok: true, already: true })
    const r = await sendRow(body.record)
    return Response.json({ ok: true, ...r })
  }

  // drain mode: everything unsent, oldest first (cap 200 per call)
  const { data: rows, error } = await supabase.from('notify_queue').select('*').is('sent_at', null).order('created_at').limit(200)
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 })
  const totals = { rows: 0, sent: 0, dead: 0, failed: 0 }
  for (const row of (rows ?? []) as QueueRow[]) {
    const r = await sendRow(row)
    totals.rows++; totals.sent += r.sent; totals.dead += r.dead; totals.failed += r.failed
  }
  return Response.json({ ok: true, ...totals })
})
