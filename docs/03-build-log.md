# SIKE — Phase 3 build log

Document ID PFT/PAIR/LOG/2026-001 (draft) · started 02 Sep 2026 · owner AI & Robotics Lab

| Milestone | What it delivers | Status | Verified by |
|---|---|---|---|
| **M1 Database** | `supabase/migrations/*` (5 files): tables, `apply_tap()` R1–R11, `zone_holders()`, alert triggers → `notify_queue`, slot guards + booking notifications, 4 metric views + queue/on-now/roster views, RLS, pg_cron jobs | **Done** | `supabase/tests/run_local.sh` — 79 checks, `M1 TESTS PASSED` on PostgreSQL 16 |
| **M2 App shell + sign-in** | `app/`: Vite + React 19 + TypeScript PWA, Google sign-in with domain gate (S1), tab bar, manifest + icons, service worker (precache + push handler) | **Done** (code) · deploy needs the owner's accounts, see `04-deploy.md` | `tsc` clean · `vite build` OK · screenshot S1 |
| **M3 Roster** | S2 booking with day tabs (today + 3), "On now" strip, zones × hours grid, book/cancel sheets, mark leave, take a break; S8 admin day view with approve/reject, add/remove/cover slots | **Done** | screenshots S2, S2-tomorrow, book sheet, S8 |
| **M4 Batch flow** | S3 my zone (segmented when holding several posts), S4 new batch, S5 start sheet with effective pre-fill, S3b Undo bar (60 s), To demo sheet, live TOE/ToT clocks, own-zone card, Realtime refetch | **Done** | screenshots S3, S4, S5, To demo, Undo · mock apply_tap mirrors R1–R11 |
| **M5 Push** | `src/lib/push.ts` (subscribe, refresh), `src/sw.ts` (push → notification with tag-replace, click → screen), `supabase/functions/notify/index.ts` (webhook + drain, 404/410 cleanup, retry) | **Done** (code) · needs VAPID keys + webhook, see `04-deploy.md` §3 | build OK · cannot be end-to-end tested without a Supabase project |
| **M6 Demo host** | S9 in My zone: Start/Done, live attendance from "to demo" taps, by-zone split, host head-count; timetable settings; "Create today's demos" | **Done** | screenshot S9 |
| **M7 Dashboard + admin** | S6 date picker, KPIs, per-zone table + one-scale ToT/TOE bars, demos, batches; S7 admin batches (close/reopen/delete, orphan departures) and settings | **Done** | screenshots S6, S7 ×2 |
| **M8 Offline outbox** | `src/lib/outbox.ts`: IndexedDB queue, ordered drain, idempotent `tap_id`, RuleError dropped + surfaced, network errors retried every 5 s / on reconnect; pending badge on the tab bar | **Done** | unit tests for time helpers (7) · outbox exercised through the tap pipeline in mock mode |
| **M9 End of day + guides** | `eod_close()` + `minute_tick()` + `create_todays_demos()` scheduled (migration 5); `docs/04-deploy.md`; `docs/05-facilitator-guide.md` | **Done** (code + docs) · cron verified in Supabase at deploy | SQL tests for eod_close and minute_tick |

## What is verified, and how far

| Layer | Verified here | Still to verify on the real stack |
|---|---|---|
| Database | Real PostgreSQL 16: every rule, the worked example (ΣTOE 51:55 + ΣToT 04:00 = 55:55), roster resolution, Undo, EOD, reminders, RLS | `pg_cron` jobs firing in Supabase; Realtime publication |
| App | Type-checked, built for production, every screen rendered and clicked through against the in-memory mock (light + dark), 7 unit tests | Sign-in redirect flow with Google; Realtime latency; iOS push after Home-Screen install |
| Push | Edge Function written against `npm:web-push`; payload/tag contract matches `sw.ts` | Delivery on Android Chrome and iOS Safari |

## Decisions made while building (inside the agreed design)

| # | Note |
|---|---|
| 1 | `tap_events.batch_id` is `on delete set null` — undoing an Intro Start deletes the batch but keeps the audit row. |
| 2 | `tap_events.seq` (bigserial) gives strict arrival order for Undo; `server_ts` uses `clock_timestamp()`. |
| 3 | Zone parameters are `int` (not `smallint`) so JavaScript numbers bind without casts. |
| 4 | Breaks and leave are auto-approved on insert; only zone and demo-host bookings need approval. |
| 5 | Extra notifications, cheap and useful: `booking_requested` (to admins) and `booking_approved` / `booking_rejected` (to the facilitator). |
| 6 | `demo_departures.tap_event_id` is deferrable — the audit row is written at the end of `apply_tap`. |
| 7 | Example demo times (settings + docs): weekdays 11:00 · 14:00 · 17:00; weekends 10:30 · 12:00 · 14:00 · 16:00 · 18:00 — placeholders until the admin enters the real ones. |
| 8 | Push recipients are resolved in SQL (`notify_queue` rows per person); the Edge Function only sends. Reminders and pending-booking pushes come from `minute_tick()` every minute. |
| 9 | An admin may tap in any zone (R1) — needed to cover an unheld Intro and for testing. |
| 10 | The app has a mock mode (`VITE_MOCK=1`, `?as=a…e|admin`) for training and screenshots; it is not the source of truth for rules. |
| 11 | Offline: the outbox sends taps in order and shows a pending badge; the screen reflects a parked tap only after it reaches the server (Realtime refetch). Documented in the facilitator guide. |

## Owner actions before go-live

Supabase project + `npx supabase db push` + `admin_emails` · Google OAuth client · VAPID keys + `notify` deploy + webhook · GitHub repo + Cloudflare Pages with three env vars · real demo times in Settings. Full steps: `docs/04-deploy.md`.

## Deployment progress (Phase 5)

| Step | Status | Date | Notes |
|---|---|---|---|
| 1 Supabase project | **Done** | 02 Sep 2026 | project ref `dtfcljjsnbzpwunghzud` · PostgreSQL 17.6 · migrations 0001–0005 applied · 3 cron jobs listed · `admin_emails` set |
| 2 Google sign-in | **Done** | 02 Sep 2026 | OAuth client (Internal audience) · Google provider enabled · Site URL still `http://localhost:5173` until Step 4 gives the Pages URL |
| 3 Push | **Done** | 04 Sep 2026 | `notify` deployed · VAPID secrets set · `sike-notify` webhook (Insert on `notify_queue`) · public key in `app/.env.local` |
| 4 GitHub + Cloudflare Pages | pending | | IRIA GitHub account · root `app` · `npm run build` · `dist` · three env vars |
| 5 First-run checks | pending | | see `04-deploy.md` §5 |
