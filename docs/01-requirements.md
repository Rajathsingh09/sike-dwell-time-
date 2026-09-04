# SIKE — Requirements Specification

| | |
|---|---|
| **Document ID** | PFT/PAIR/SPEC/2026-001 *(draft — confirm department code)* |
| **App name** | **SIKE** = **S**equence · **I**nform · **K**eep time · **E**ngage |
| **Site** | PARSEC Whitefield |
| **Owner** | AI & Robotics Lab, Param Foundation |
| **Version / Date** | v0.3 · 02 Sep 2026 |
| **Status** | Agreed — v0.3 adds time-slot rostering and the demo space; 2 small items open, see §6 |

**Legend used throughout:** **(C)** = confirmed by owner on 02 Sep 2026 · **(P)** = proposed default awaiting sign-off (numbered D-items in the design doc) · **(?)** = open question, see §6.

---

## 1. Purpose

Measure how long visitor groups spend at PARSEC Whitefield — inside each zone and between zones — **without sensors or new hardware**, by letting the facilitators already stationed in each zone tap two buttons (Start, Done) on their own phones.

SIKE does three jobs in one app **(C)**:

| Job | What it means on the floor |
|---|---|
| **Keep time** | Every zone records Start and Done for every batch → dwell metrics |
| **Sequence** | Facilitators hold zones in **time slots** (booked, approved, with breaks, rotation and cover); batches move Intro → Zone 1 → 2 → 3 → 4 |
| **Inform** | The next zone is alerted twice: when a batch is *engaging* at the previous zone, and when it is *heading over* |

---

## 2. Scope

### 2.1 In scope (v1)

| # | Item | Status |
|---|---|---|
| S1 | Progressive web app (PWA) installed from a link; Android and iPhone | (C) |
| S2 | Google sign-in, restricted to `@paramfoundation.org` and `@paraminnovation.org` | (C) |
| S3 | Zone rostering by time slot: facilitators book 1-hour slots up to 3 days ahead, admin approves; more than one facilitator per zone; breaks, rotation, leave and cover | (C) |
| S4 | Batch creation at Intro: head-count + age band | (C) |
| S5 | Start / Done per zone; head-count adjustable at each zone's Start | (C) |
| S6 | Undo last tap within 60 seconds | (C) |
| S7 | Several batches on the floor at once, any number engaging in one zone; each zone sees a queue | (C) |
| S8 | Two-stage push notifications to the next zone | (C) |
| S9 | Metrics: TOE, ToT, total dwell | (C) |
| S10 | In-app reporting: own-zone card + zone-by-zone dashboard | (C) |
| S11 | Admin role for named emails set at deploy | (C) |
| S12 | Stuck batch auto-closes at end of day, flagged incomplete, excluded from averages | (C) |
| S13 | Backend: Supabase (Postgres, Auth, Realtime, Edge Functions); PWA hosted on Cloudflare Pages | (C) |
| S14 | Offline-tolerant taps: recorded on the phone, synced when the network returns | (C) |
| S15 | Admin day view: the whole day's roster on one screen — who is where, gaps, pending bookings | (C) |
| S16 | Demo space inside Zone 4: fixed demo timetable (3 on weekdays, 5 on weekends; admin-modifiable), a demo host slot, host Start/Done, optional host head-count | (C) |
| S17 | "To demo" tap on a batch card with a number, when part of a batch leaves for the demo; demo attendance = sum of these | (C) |
| S18 | Operating calendar: Tue–Sun 09:00–20:00, Mondays closed | (C) |

### 2.2 Out of scope (v1)

| Item | Note |
|---|---|
| Anything visitor-facing | Visitors never touch a screen; SIKE is staff-only |
| Tracking individual visitors | Only group counts and an age band are stored — no personal data |
| Sensors, cameras, beacons | Facilitators are the sensor |
| Google Sheet auto-sync, CSV export | Not selected for v1; design keeps a one-line export path so data can land in an approved Google system later |
| Multi-site | Whitefield only; data model carries a `site` field so a second PARSEC can be added |
| Editing old timestamps | Only Undo (60 s); admins can *close* a stuck batch, not rewrite times |
| Where visitors go after a demo | Mixed, no fixed pattern — not tracked; a visitor's journey ends, for SIKE, when they leave their batch |
| Leave approval workflow | SIKE records leave so the roster shows the gap; HR approval stays wherever it is today |

---

## 3. Content

### 3.1 Definitions

| Term | Definition |
|---|---|
| **Zone** | One of five stations in fixed order: **Intro → Zone 1 → Zone 2 → Zone 3 → Zone 4** (C). Real display names: **(?)** |
| **Facilitator** | Staff member signed in with a Foundation Google account, holding one or more zones **during an approved slot** |
| **Slot** | One person in one zone (or hosting the demo) from a start time to an end time; grid of 1 hour by default; booked by the facilitator, approved by an admin; may be created ad hoc by an admin (cover, swap) |
| **Break** | A short slot during which a facilitator is away; their zone falls to cover (see FR-06b) |
| **Leave** | A whole day marked unavailable by the facilitator, up to 3 days ahead or more, so the roster shows the gap early |
| **Demo** | A live experiment in the demo space inside Zone 4, at a timetabled time, run by a host facilitator; visitors are called by announcement |
| **Batch** | One group of visitors moving through the floor together; created at Intro |
| **Batch ID** | Auto-generated per day, e.g. `02SEP-07` = 7th batch on 02 Sep (C) |
| **Leg** | A batch's stay in one zone: `start_at`, `done_at`, `count_in` |
| **Head-count** | Visitors in the batch; entered at Intro, may be corrected at each zone's Start (C) |
| **Age band** | One choice per batch: under 10 · 10–15 · 16–25 · adults · mixed (C) |
| **Closing time** | 20:00 IST — the end-of-day auto-close runs at this time (C) |
| **Operating days / hours** | Tuesday to Sunday, 09:00–20:00 IST; Mondays closed (C) |
| **Demo timetable** | Fixed clock times: 3 per weekday, 5 per weekend day; admin can modify (C) |
| **Effective head-count** | A leg's `count_in` minus everyone recorded as having left that leg for the demo; pre-fills the next zone's Start |

### 3.2 Metrics

| Metric | Formula | Where it lives |
|---|---|---|
| **TOE** — Time of Engagement, zone *z* | `done_at(z) − start_at(z)` | inside a zone |
| **ToT** — Time of Transition, *z → z+1* | `start_at(z+1) − done_at(z)` | the gap between zones |
| **Total dwell** | `done_at(Zone 4) − start_at(Intro)` | whole visit |
| **Identity check** | `Total dwell = Σ TOE + Σ ToT` | used to validate every completed batch |

Per batch that gives **5 TOE values, 4 ToT values, 1 total dwell.** Visitors who leave a batch for the demo are counted out of it (effective head-count); the batch's clocks continue for those who stay.

| Demo metric | Formula |
|---|---|
| **Demo duration** | `done_at − started_at` of the demo, tapped by the host |
| **Demo attendance** | Σ of the "to demo" numbers tapped by zones for that demo (host head-count, if typed, shown beside it as a check) |
| **Departures per batch** | Σ of "to demo" numbers across its legs |

Averages (per zone, per day) are computed **only over complete batches**; incomplete batches (§3.6) are counted but excluded (C).

### 3.3 Batch lifecycle

```mermaid
stateDiagram-v2
    [*] --> Intro_engaging : Intro taps Start (count, age band)
    Intro_engaging --> Transit_to_Z1 : Intro taps Done
    Transit_to_Z1 --> Z1_engaging : Zone 1 taps Start (count adjustable)
    Z1_engaging --> Transit_to_Z2 : Zone 1 taps Done
    Transit_to_Z2 --> Z2_engaging : Zone 2 taps Start
    Z2_engaging --> Transit_to_Z3 : Zone 2 taps Done
    Transit_to_Z3 --> Z3_engaging : Zone 3 taps Start
    Z3_engaging --> Transit_to_Z4 : Zone 3 taps Done
    Transit_to_Z4 --> Z4_engaging : Zone 4 taps Start
    Z4_engaging --> Complete : Zone 4 taps Done
    Complete --> [*]

    Intro_engaging --> Incomplete : end of day
    Transit_to_Z1 --> Incomplete : end of day
    Z1_engaging --> Incomplete : end of day
    Transit_to_Z2 --> Incomplete : end of day
    Z2_engaging --> Incomplete : end of day
    Transit_to_Z3 --> Incomplete : end of day
    Z3_engaging --> Incomplete : end of day
    Transit_to_Z4 --> Incomplete : end of day
    Z4_engaging --> Incomplete : end of day
    Incomplete --> [*]
```

Every `*_engaging` state is a **TOE** clock; every `Transit_*` state is a **ToT** clock.

### 3.4 Alerts (Inform)

| Trigger | Who is alerted | Message (push + in-app queue) |
|---|---|---|
| Zone *z* taps **Start** | every facilitator holding zone *z+1* | `Batch 02SEP-07 · 24 visitors · engaging at {zone z}` |
| Zone *z* taps **Done** | every facilitator holding zone *z+1* | `Batch 02SEP-07 · 24 visitors · heading to you` |
| Zone 4 taps **Done** | nobody | batch marked complete |
| Undo within 60 s | same recipients | previous alert withdrawn / corrected |

Delivery: **Web Push** (VAPID) sent from a Supabase Edge Function (C — push chosen). The same events update each zone's **queue screen** in real time, so a facilitator with the app open sees the change even before the notification arrives.

**Who "holds zone z+1" is resolved at the moment of the tap:** everyone with an approved slot covering that minute, minus anyone on a break. If that leaves nobody, the alert goes to the holders of zone *z* (the previous zone), and if that is also empty, to the admins (C — cover defaults to the neighbouring zone).

Phone requirements (C — mixed fleet):

| Phone | Push works when |
|---|---|
| Android (Chrome) | app added to Home Screen, notifications allowed |
| iPhone | iOS 16.4 or newer, app added to Home Screen from Safari, notifications allowed |

### 3.5 Functional requirements

| ID | Requirement | Status |
|---|---|---|
| **Sign-in** | | |
| FR-01 | Google sign-in only | (C) |
| FR-02 | Accept only `@paramfoundation.org` and `@paraminnovation.org`; others see "Use your Foundation account" | (C) |
| FR-03 | Emails listed in the admin config get the **admin** role; everyone else is **facilitator** | (C) |
| **Zones (Sequence)** | | |
| FR-04 | Roster screen shows today and the next 3 days as a grid of zones × hours (default 1-hour cells, admin-adjustable); each cell shows who holds it; a strip at the top shows who is on **now** | (C) |
| FR-05 | A facilitator books a slot by tapping an empty cell (zone or demo host); the booking is *pending* until an admin approves it; several people may hold one zone | (C) |
| FR-05b | A facilitator can mark a whole day as leave (any future date) and can add a break inside their own slot | (C) · leave horizon (P — D9) |
| FR-06 | Admin day view: the full day on one screen — approve/reject pending bookings, add or move slots (cover, swap, rotation), see unheld hours in amber and leave for the day | (C) |
| FR-06b | An unheld zone is covered automatically for alerts by the previous zone's holder; an admin may also assign explicit cover | (C) · Intro falling back to admins (P — D13) |
| FR-06c | A facilitator gets a push reminder 5 minutes before their slot starts | (P — D11) |
| FR-06d | Only approved slots count for holding a zone; a facilitator without an approved slot for a zone cannot tap in it. A booking still pending at its start time stays pending and the admin gets a push | (C) · pending-at-start rule (P — D14) |
| **Batches (Keep time)** | | |
| FR-07 | Only Intro can create a batch; fields: head-count (1–200, required), age band (required) | (C) |
| FR-08 | Batch ID auto-assigned per day (`DDMMM-NN`) | (C) |
| FR-09 | Each zone's screen lists batches heading to it, oldest first, with status *engaging at previous* / *heading to you* and the head-count | (C) |
| FR-10 | Tapping **Start** on a queued batch pre-fills the previous head-count; facilitator may change it before confirming; original count kept | (C) |
| FR-11 | **Done** ends the leg; batch moves to the next zone's queue | (C) |
| FR-11b | **To demo** on an engaging batch records how many visitors left it for the demo; the batch's effective head-count drops by that number and the next zone's Start pre-fills with the effective count | (C) |
| FR-11c | Any number of batches may be engaging in one zone at the same time, each with its own clock | (C) |
| FR-12 | **Undo** reverses the last Start/Done by the same facilitator within 60 s | (C) |
| FR-13 | Taps are stamped with the phone's time and queued locally if offline; synced when back online; server records receive-time too | (C) |
| **Alerts (Inform)** | | |
| FR-14 | Push to next zone on Start and on Done, as in §3.4 | (C) |
| FR-15 | Alerts also render in the in-app queue in real time | (C) |
| **Demo space** | | |
| FR-23 | The demo timetable (weekday times, weekend times) is set by an admin and can be changed; the day's demos appear on the roster as demo-host slots to be booked like any other | (C) |
| FR-24 | The demo host sees the day's demos, taps **Start** and **Done** on each, and may type a head-count | (C) |
| FR-25 | Demo attendance = sum of "to demo" numbers tapped between 30 minutes before the demo's scheduled time and its Done; taps outside any window are listed for the admin | (C) · 30-minute window (P — D12) |
| FR-26 | Demo Start sends a push to all zone holders ("Demo started — expect departures") | (P — D10) |
| **Reporting** | | |
| FR-16 | Own-zone card: today's batch count, average TOE, average ToT-in, live batch clock | (C) |
| FR-17 | Dashboard: all five zones side by side — batches, average TOE, average ToT; total dwell for the day; demos today with duration and attendance; visible to everyone signed in | (C) |
| FR-18 | Dashboard date picker for past days | (C) |
| **Stuck batches** | | |
| FR-19 | At closing time (20:00 IST) any batch not Complete becomes **Incomplete**: flagged, kept, excluded from averages; any demo without Done is closed the same way | (C) |
| FR-20 | Admin can close or delete an Incomplete batch and see the list of them | (C) |
| **Data protection** | | |
| FR-21 | No visitor personal data is collected — counts and age band only | (C) |
| FR-22 | Staff data stored: name, email, photo from Google, zone history, taps | (C) |

### 3.6 Non-functional requirements

| Area | Requirement |
|---|---|
| Speed of use | Any floor action ≤ 2 taps; buttons sized for one hand; works with screen brightness low |
| Alert latency | Target ≤ 5 s from tap to notification on the next zone's phone |
| Network | Guest WiFi may drop: taps never block on the network (FR-13) |
| Time | All times in Asia/Kolkata; dates shown DD MMM YYYY |
| Devices | Android Chrome and iOS Safari (16.4+); phone and small tablet layouts |
| Hosting | Supabase for data/auth/realtime/push; PWA static files on Cloudflare Pages |
| Compliance | DPDP Act 2023 friendly by design: no visitor PII; staff data minimal and purpose-bound |

---

## 4. Roles & Responsibilities

| Role | Can do | Cannot do |
|---|---|---|
| **Facilitator** | Sign in · book zone or demo-host slots up to 3 days ahead · mark leave · add a break · (Intro) create batches · Start / Done / To demo / Undo · adjust head-count on Start · (as host) Start / Done a demo · see own-zone card and dashboard | Tap in a zone without an approved slot · create batches from a non-Intro zone · edit old timestamps · close others' stuck batches |
| **Admin** (named emails) | Everything a facilitator can · approve/reject bookings · add, move or remove slots and cover · see the day view · see and close/delete Incomplete batches · view any date · change closing time, hours, slot length, age bands, demo timetable | Rewrite timestamps (v1) |
| **System** | Send alerts · run end-of-day auto-close · compute metrics · enforce zone order | — |
| **Owner (AI & Robotics Lab)** | Approves this spec · supplies admin emails, zone names, closing time · reviews metrics after pilot | — |

---

## 5. Review

| | |
|---|---|
| Reviewer | Rajath Singh R, AI & Robotics Lab |
| Review trigger | Sign-off on this draft → Phase 2 (design) begins |
| Next review | After the first week of live use at PARSEC Whitefield: check TOE/ToT plausibility, alert reliability, stuck-batch rate |
| Change log | v0.1 — 02 Sep 2026 — first draft · v0.2 — 02 Sep 2026 — defaults confirmed; hosting, closing time, age bands · v0.3 — 02 Sep 2026 — zone assignment becomes time-slot rostering (book → approve, breaks, leave, cover, 3-day horizon, 1-hour grid); demo space inside Zone 4 with host Start/Done and "to demo" taps; operating calendar Tue–Sun 09:00–20:00; no cap on concurrent batches per zone |

---

## 6. Open items

None of these block design; the build uses placeholders until answered.

| # | Question | Needed by | Placeholder until then |
|---|---|---|---|
| Q1 | Department code for the document ID (`PFT/____/SPEC/2026-001`) | sign-off | `PAIR` |
| Q2 | Admin email(s) | deploy (Phase 5) | `[admin@paramfoundation.org]` |
| Q3 | The actual demo clock times for weekdays (3) and weekends (5) | deploy — admin enters them in settings | weekdays 11:00 · 14:00 · 17:00; weekends 10:30 · 12:00 · 14:00 · 16:00 · 18:00 |

Resolved 02 Sep 2026: zone names stay Intro / Zone 1–4 · closing time 20:00 IST · age bands kept · hosting Cloudflare Pages · all proposed defaults accepted · hours 09:00–20:00 Tue–Sun · 1-hour grid · 3-day booking horizon.
