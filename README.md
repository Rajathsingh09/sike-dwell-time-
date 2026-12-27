# SIKE · Measuring visitor dwell time

**SIKE was built to measure how long visitors spend at PARSEC Whitefield, with facilitators acting as checkpoints along the route.**

At each zone, the facilitator taps **Start** on their phone when a group arrives and **Done** when it leaves. SIKE uses those timestamps to measure time in each zone and time between zones. The team can measure a visit using the phones they already carry, without installing sensors.

**Total dwell time** runs from the first Start at Intro to the final Done at Zone 4. Each group has one timeline, even when its headcount changes.

[![SIKE mobile screens showing sign-in, a live Zone 2 timer, a headcount check and the option to undo a tap.](docs/screens/screens-floor.png)](docs/screens/screens-floor.png)

*Sequence · Inform · Keep time · Engage*  
Param Foundation · AI & Robotics Lab · Mock screens

[Follow a group](#follow-a-group) · [Architecture](#system-architecture) · [Try the app](#try-the-app) · [Verification](#verification) · [Project documents](#project-documents)

## Follow a group

The [database test](supabase/tests/m1_tests.sql) replays a visit from the design specification. A group of 24 starts at **10:02:10** in Intro and finishes Zone 4 at **10:58:05**. Here’s what happens at the handoff from Zone 1 to Zone 2.

| Time | What happens | What SIKE measures |
| --- | --- | --- |
| 10:23:05 | The Zone 1 facilitator taps Done | The transition clock starts. |
| 10:24:20 | The Zone 2 facilitator counts 22 people and taps Start | The gap between checkpoints was 1 min 15 sec. |
| 10:31:00 | 12 people leave for a demonstration | Zone 3 expects 10 people. |
| 10:33:50 | The Zone 2 facilitator taps Done | This group spent 9 min 30 sec in Zone 2. |

Across Intro and four zones, the [metric views](supabase/migrations/0003_views.sql) split the group’s total dwell time into time spent in zones and time spent moving or waiting between them.

| Time in zones | Time between zones | Total dwell |
| ---: | ---: | ---: |
| 51 min 55 sec | 4 min 00 sec | **55 min 55 sec** |

[![The mock dashboard shows a 55 min 55 sec visit, green bars for time in zones and orange bars for transitions. Admin screens show staffing, batches and settings.](docs/screens/screens-dashboard-admin.png)](docs/screens/screens-dashboard-admin.png)

**Reading the results.** The 55 min 55 sec describes the group’s journey. Visitors who left for the demonstration may have spent a different amount of time on the route. The taps alone can’t distinguish a queue from a slow walk or tell us whether an individual paid attention. SIKE records a headcount and an age band for each group. Staff accounts identify who logged each tap.

## System architecture

[![System design showing staff phones, the installed web app, Supabase authentication, PostgreSQL, Realtime and Web Push.](docs/figures/architecture.png)](docs/figures/architecture.png)

| Component | Job |
| --- | --- |
| [React and TypeScript app](app/src/screens/MyZone.tsx) | Shows the current assignment, the active group and the groups approaching. Vite and a [service worker](app/src/sw.ts) package it as an installable web app. |
| [IndexedDB queue](app/src/lib/outbox.ts) | Saves taps on the phone, sends them in order and retries when a connection returns. |
| [Supabase client](app/src/lib/api.supabase.ts) | Signs staff in with Google, sends taps to PostgreSQL and listens for changes while the app is open. |
| [PostgreSQL rules](supabase/migrations/0002_functions.sql) | Check the facilitator’s assignment and the order of zones before accepting a tap. [Access policies](supabase/migrations/0004_rls.sql) separate staff and admin permissions. |
| [Notification service](supabase/functions/notify/index.ts) | Sends Web Push alerts to the next zone. The batch tag lets a departure update replace its earlier alert. |

### What happens if the connection drops?

Suppose Zone 1 taps Done and the server saves it, but the reply never reaches the phone. The phone keeps the tap pending and sends the **same tap ID** again. PostgreSQL recognises it and returns the saved result. The group leaves Zone 1 only once.

The phone retries every five seconds and on reconnect. A pending badge shows what’s waiting. The zone display catches up after the server accepts the tap. If phone and server times differ by more than ten minutes under the default settings, SIKE uses server time and flags the difference. A long outage can therefore affect measured durations.

<details>
<summary>Trace a handoff from Zone 1 to Zone 2</summary>

[![The same accepted tap updates open screens through Realtime and queues an alert for the next phone.](docs/figures/handoff.png)](docs/figures/handoff.png)

The diagram uses a separate 18-person example. Start tells Zone 2 that a group is at Zone 1. Done changes the message to “heading to you”.

</details>

### Who receives the alert when shifts change?

The roster assigns people to time slots. SIKE records who started each visit and who finished it, so a colleague can take over mid-visit. The demo host can also record attendance while the rest of the group continues.

[![Roster, booking sheet, new group form and demonstration host screens.](docs/screens/screens-roster-demo.png)](docs/screens/screens-roster-demo.png)

<details>
<summary>See the rotation plan and the dark mode screen</summary>

[![A sample day with rotation, breaks, pending bookings and cover for an absent colleague.](docs/figures/roster.png)](docs/figures/roster.png)

[Open My Zone in dark mode](docs/screens/s3-myzone-dark.png)

</details>

## Try the app

Use Node.js 22.12+ and npm. Training mode uses [sample groups](app/src/lib/api.mock.ts) in memory and needs no Supabase account or API keys.

```sh
cd app
npm ci
```

**Windows PowerShell**

```powershell
$env:VITE_MOCK = "1"
npm run dev
```

**macOS or Linux**

```sh
npm run dev:mock
```

Open the local address printed by Vite and append `/zone?as=c`. Tap **Done**, then **Undo** within 60 seconds. Try `/zone?as=a` to create a group at Intro or `/dashboard?as=admin` to inspect the sample timings. In PowerShell, clear the training setting with `Remove-Item Env:VITE_MOCK` before building for a real backend.

## Verification

| Check | Result |
| --- | --- |
| [Database suite](supabase/tests/m1_tests.sql) | 79 checks passed on local PostgreSQL 16, including duplicate taps, zone order, staffing, permissions and timing. |
| [Time helpers](app/src/lib/__tests__/time.test.ts) | 7 tests passed, covering durations, time zones, service dates and the booking grid. |
| App | TypeScript, mock build and production build passed. The mock walkthrough covered Done, Undo, the Start form, roster and dashboard. |
| Offline recovery | In a browser simulation, two taps survived an interrupted connection. The restored queue sent Start before Done. |
| Live services | Google sign-in, hosted Realtime, scheduled jobs and push delivery on physical phones still need end-to-end verification. |

Run `npm test` and `npm run build` from `app/`. For the database checks, use [the local test runner](supabase/tests/run_local.sh) from the project root against a disposable PostgreSQL installation. Its [test harness](supabase/tests/local_harness.sql) substitutes for Supabase authentication.

## Project documents

| Document | What it covers |
| --- | --- |
| [Facilitator guide](docs/05-facilitator-guide.md) | Install the app, book a zone and hand a group to the next facilitator. |
| [Requirements](docs/01-requirements.md) | Definitions, scope, roles and open decisions. |
| [Design specification](docs/02-design.html) | Screen layouts, worked examples and the original diagrams. Download the HTML file and open it in a browser. |
| [Build log](docs/03-build-log.md) | How the implementation changed during development and which rollout checks remain. |
| [Deployment guide](docs/04-deploy.md) | Configure Supabase, Google sign-in, Web Push and Cloudflare Pages. |
| [Database and rules](docs/06-database.md) | Apply the schema, run the SQL checks and review all eleven rules. |

The timing example follows the SQL test, which schedules the demo for 11 AM. The earlier design uses 11:30 AM. Both illustrate a group splitting during its visit.
