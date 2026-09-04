// SIKE — Web Push subscription on the phone (design §5). Needs VITE_VAPID_PUBLIC_KEY.

import type { Api } from './api'

export type PushState = 'unsupported' | 'not-installed' | 'denied' | 'default' | 'granted'

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
}

export function isIOS(): boolean {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
}

export function pushState(): PushState {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    // iOS Safari exposes PushManager only when installed to the Home Screen
    return isIOS() && !isStandalone() ? 'not-installed' : 'unsupported'
  }
  return Notification.permission as PushState
}

/** Ask permission (must be called from a user gesture) and register the subscription with the server. */
export async function enablePush(api: Api): Promise<PushState> {
  const state = pushState()
  if (state === 'unsupported' || state === 'not-installed') return state
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm as PushState
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined
  if (!key) { console.warn('SIKE: VITE_VAPID_PUBLIC_KEY not set; push disabled'); return 'granted' }
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) as BufferSource })
  }
  await api.savePushSubscription(sub.toJSON(), navigator.userAgent.slice(0, 200))
  return 'granted'
}

/** Keep the server copy fresh on each app open (endpoints can rotate). */
export async function refreshPush(api: Api): Promise<void> {
  if (pushState() !== 'granted') return
  try {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) await api.savePushSubscription(sub.toJSON(), navigator.userAgent.slice(0, 200))
  } catch (e) { console.warn('SIKE: push refresh failed', e) }
}
