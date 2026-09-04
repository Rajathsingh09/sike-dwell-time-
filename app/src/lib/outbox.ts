// SIKE — offline outbox (design §7, FR-13).
// A tap is saved on the phone first, then sent. Sent in order, one at a time; a tap that fails on the
// network stays and is retried; a tap the database refuses (RuleError) is dropped and reported.

import { get, set } from 'idb-keyval'
import type { Api } from './api'
import { RuleError, type Tap, type TapResult } from './types'

const KEY = 'sike-outbox-v1'

export interface OutboxItem { tap: Tap; enqueued_at: string; attempts: number }
export type OutboxListener = (state: { pending: number; flushing: boolean; lastError: string | null }) => void

export class Outbox {
  private queue: OutboxItem[] = []
  private flushing = false
  private lastError: string | null = null
  private listeners = new Set<OutboxListener>()
  private timer: number | undefined
  private ready: Promise<void>

  constructor(private api: Api, private onRefused: (tap: Tap, message: string) => void, private onApplied: (tap: Tap, result: TapResult) => void) {
    this.ready = get<OutboxItem[]>(KEY).then(q => { this.queue = q ?? []; this.emit() }).catch(() => { this.queue = [] })
    window.addEventListener('online', () => this.flush())
    this.timer = window.setInterval(() => { if (this.queue.length) this.flush() }, 5000)
  }

  dispose() { if (this.timer) clearInterval(this.timer) }

  subscribe(cb: OutboxListener) { this.listeners.add(cb); cb(this.state()); return () => { this.listeners.delete(cb) } }
  state() { return { pending: this.queue.length, flushing: this.flushing, lastError: this.lastError } }
  private emit() { const s = this.state(); this.listeners.forEach(l => l(s)) }
  private async persist() { try { await set(KEY, this.queue) } catch { /* storage unavailable: keep in memory */ } }

  /**
   * Enqueue and try to send immediately. Resolves with the result when the tap reached the server in this
   * call; resolves with null when it is parked for later (offline). Rejects with RuleError when refused.
   */
  async send(tap: Tap): Promise<TapResult | null> {
    await this.ready
    this.queue.push({ tap, enqueued_at: new Date().toISOString(), attempts: 0 })
    await this.persist(); this.emit()
    const results = await this.flush()
    if (results.has(tap.tap_id)) {
      const r = results.get(tap.tap_id)!
      if (r instanceof RuleError) throw r
      return r
    }
    return null
  }

  /** Drain in order. Stops at the first network failure. */
  async flush(): Promise<Map<string, TapResult | RuleError>> {
    const out = new Map<string, TapResult | RuleError>()
    if (this.flushing) return out
    await this.ready
    this.flushing = true; this.emit()
    try {
      while (this.queue.length) {
        const item = this.queue[0]
        try {
          const result = await this.api.applyTap(item.tap)
          this.queue.shift(); await this.persist()
          this.lastError = null
          out.set(item.tap.tap_id, result)
          this.onApplied(item.tap, result)
        } catch (e) {
          if (e instanceof RuleError) {
            this.queue.shift(); await this.persist()
            out.set(item.tap.tap_id, e)
            this.onRefused(item.tap, e.message)
            continue
          }
          // network / server unavailable: keep it, retry later
          item.attempts += 1
          this.lastError = navigator.onLine ? 'Could not reach the server — will retry' : 'Offline — saved on this phone'
          await this.persist()
          break
        }
      }
    } finally {
      this.flushing = false; this.emit()
    }
    return out
  }
}
