# SIKE — Sequence · Inform · Keep time · Engage

Facilitator app for measuring visitor dwell time at PARSEC Whitefield without sensors.
Facilitators hold zones in time slots and tap **Start / Done** per visitor batch; the app computes
**TOE** (time of engagement), **ToT** (time of transition) and total dwell, and pushes alerts to the next zone.

| Doc | What |
|---|---|
| `docs/01-requirements.md` | Requirements v0.3 (agreed 02 Sep 2026) |
| `docs/02-design.html` | Design v0.2 — screens, data, alert path, metric SQL, sign-off D1–D14 |
| `docs/03-build-log.md` | Milestone log for Phase 3 — what is built and how it was verified |
| `docs/04-deploy.md` | Deployment guide: Supabase, Google sign-in, push, Cloudflare Pages, first-run checks |
| `docs/05-facilitator-guide.md` | One-page guide for facilitators (install + daily use) |

## Layout

```
supabase/
  migrations/      five files applied in name order: schema · functions (apply_tap, zone_holders, triggers, jobs) · views · RLS · cron
  functions/       notify/ — Edge Function that sends Web Push from notify_queue
  tests/           local_harness.sql · m1_tests.sql · run_local.sh
app/               Vite + React + TypeScript PWA — src/screens (S1–S9), src/lib (api, outbox, push, taps), src/sw.ts
                   npm run dev · npm run dev:mock (no backend) · npm run build · npm test
docs/              specifications and build log
```

## Database (M1) — how to apply

1. Create a Supabase project (region: `ap-south-1`, Mumbai, is the closest).
2. Link the project (the CLI runs through `npx`, nothing to install): `npx supabase login` → `npx supabase link --project-ref <ref>`.
3. Apply the migrations: `npx supabase db push` (a second run prints "Remote database is up to date" — that is success).
4. Set the admin emails (this is the only setting that has no safe default):

   ```sql
   update app_settings set value = '["<admin-1>@paramfoundation.org","<admin-2>@paramfoundation.org"]'
    where key = 'admin_emails';
   ```

   Everything else (hours 09:00–20:00, 1-hour grid, 3-day booking horizon, age bands, demo timetable,
   20:00 auto-close) is seeded and editable from the admin screen later.
5. Enable **Google** under Authentication → Providers (client ID and secret from a Google Cloud OAuth client
   whose authorised redirect URI is `https://<ref>.supabase.co/auth/v1/callback`).

`pg_cron` is enabled by migration 5 (Supabase has the extension available). Three jobs are scheduled:
`sike-eod-close` 14:30 UTC (= 20:00 IST), `sike-minute-tick` every minute, `sike-demos-today` 03:30 UTC Tue–Sun.

## Running the database tests locally

Needs a local PostgreSQL 15+ (no Supabase required — `tests/local_harness.sql` stands in for `auth.*`).

```bash
PGHOST=localhost PGPORT=5432 PGUSER=postgres supabase/tests/run_local.sh
```

The script creates a throwaway database, applies the harness and all migrations, replays the worked example
from the design (batch 02SEP-07: ΣTOE 51:55 + ΣToT 04:00 = total dwell 55:55, 12 visitors leaving for the
11:00 demo) and the roster example (rotation, break, leave, cover, pending booking), then checks rules R1–R11,
the alert queue, Undo, end-of-day close, reminders and RLS. It ends with `M1 TESTS PASSED`.

## Rules the database enforces (summary)

| Rule | Meaning |
|---|---|
| R1 | You can tap in a zone only while you hold it — approved slot now, automatic cover, or admin |
| R2 | Intro creates the batch: head-count 1–200, age band from settings, code `DDMMM-NN` |
| R3 | Start at zone *p* needs zone *p−1* Done; count pre-fills with the previous effective count |
| R4 | Done needs a running leg; Done at Zone 4 completes the batch |
| R5 | Undo: your own latest tap, within 60 s, and only if the batch has not moved on |
| R6 | Same `tap_id` twice → same result, no double write (offline retries are safe) |
| R7 | Metric time = phone time unless >10 min from server time (then server time + `skew` flag) |
| R8 | Taps on a closed batch are refused |
| R9 | "To demo" needs a running leg and 1 ≤ n ≤ effective count; resolves to the demo whose window is open |
| R10 | Demo Start/Done need an approved demo-host slot now; Start broadcasts to every zone holder |
| R11 | A leg keeps both `started_by` and `done_by`, so a slot handover mid-batch needs nothing special |

Data protection: no visitor personal data is stored — head-counts and an age band per group only.
