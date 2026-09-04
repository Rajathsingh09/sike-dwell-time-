/// <reference lib="webworker" />
// SIKE — service worker: app shell precache + Web Push (design §5, D3 tag-replace).
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'
import { registerRoute, NavigationRoute } from 'workbox-routing'
import { createHandlerBoundToURL } from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'

declare let self: ServiceWorkerGlobalScope

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// SPA: every navigation serves the cached index.html (Supabase calls are not navigations, so they pass through)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/auth\//] }))

interface PushPayload { title?: string; body?: string; tag?: string; kind?: string; data?: Record<string, unknown> }

self.addEventListener('push', (event: PushEvent) => {
  let p: PushPayload = {}
  try { p = event.data?.json() ?? {} } catch { p = { body: event.data?.text() ?? '' } }
  const title = p.title ?? 'SIKE'
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: p.body ?? '',
    tag: p.tag ?? undefined,          // same tag → the second alert replaces the first (D3)
    renotify: true,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    vibrate: [120, 60, 120],
    data: { kind: p.kind, ...(p.data ?? {}) }
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  const kind = (event.notification.data?.kind as string | undefined) ?? ''
  const target = kind.startsWith('booking') || kind === 'pending_booking' || kind === 'slot_reminder' ? '/roster' : '/zone'
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = all.find(c => 'focus' in c)
    if (existing) { await (existing as WindowClient).focus(); (existing as WindowClient).navigate?.(target) }
    else await self.clients.openWindow(target)
  })())
})
