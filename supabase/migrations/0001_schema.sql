-- SIKE · 0001 · schema
-- Sequence · Inform · Keep time · Engage — PARSEC Whitefield
-- Source of truth: docs/02-design.html §4 (v0.2, 02 Sep 2026)

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Settings: one row per key, JSON value. Admin-editable from S7.
-- ---------------------------------------------------------------------------
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into public.app_settings (key, value) values
  ('site',                      '"whitefield"'),
  ('site_label',                '"PARSEC Whitefield"'),
  ('timezone',                  '"Asia/Kolkata"'),
  ('open_time',                 '"09:00"'),
  ('close_time',                '"20:00"'),
  ('closed_isodows',            '[1]'),                       -- 1 = Monday (ISO)
  ('slot_minutes',              '60'),
  ('booking_horizon_days',      '3'),
  ('undo_seconds',              '60'),
  ('skew_minutes',              '10'),
  ('departure_window_minutes',  '30'),
  ('reminder_minutes',          '5'),
  ('headcount_max',             '200'),
  ('age_bands',                 '["under 10","10–15","16–25","adults","mixed"]'),
  ('demo_times_weekday',        '["11:00","14:00","17:00"]'),
  ('demo_times_weekend',        '["10:30","12:00","14:00","16:00","18:00"]'),
  ('demo_minutes',              '30'),
  ('allowed_domains',           '["paramfoundation.org","paraminnovation.org"]'),
  ('admin_emails',              '[]')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null unique,
  full_name   text,
  avatar_url  text,
  role        text not null default 'facilitator' check (role in ('facilitator', 'admin')),
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Floor
-- ---------------------------------------------------------------------------
create table if not exists public.zones (
  id        smallint primary key,
  code      text not null unique,
  name      text not null,
  position  smallint not null unique,          -- 0 = Intro … 4 = Zone 4; enforces order
  site      text not null default 'whitefield'
);

insert into public.zones (id, code, name, position) values
  (0, 'intro', 'Intro',  0),
  (1, 'z1',    'Zone 1', 1),
  (2, 'z2',    'Zone 2', 2),
  (3, 'z3',    'Zone 3', 3),
  (4, 'z4',    'Zone 4', 4)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Roster: one row = one person, one kind of thing, from a start to an end
-- ---------------------------------------------------------------------------
create table if not exists public.slots (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('zone', 'demo_host', 'break', 'leave')),
  zone_id      smallint references public.zones (id),
  profile_id   uuid not null references public.profiles (id) on delete cascade,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  status       text not null default 'pending'
               check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  is_cover     boolean not null default false,
  booked_by    uuid references public.profiles (id),
  approved_by  uuid references public.profiles (id),
  approved_at  timestamptz,
  note         text,
  created_at   timestamptz not null default now(),
  constraint slots_time_order  check (ends_at > starts_at),
  constraint slots_zone_kind   check ((kind = 'zone') = (zone_id is not null))
);
create index if not exists slots_profile_time_idx on public.slots (profile_id, starts_at);
create index if not exists slots_zone_time_idx    on public.slots (zone_id, starts_at) where kind = 'zone';
create index if not exists slots_status_idx       on public.slots (status, starts_at);

-- ---------------------------------------------------------------------------
-- Batches and legs
-- ---------------------------------------------------------------------------
create table if not exists public.batches (
  id             uuid primary key default gen_random_uuid(),
  code           text not null,                          -- 02SEP-07
  service_date   date not null,
  seq            smallint not null,
  site           text not null default 'whitefield',
  age_band       text not null,
  initial_count  smallint not null check (initial_count between 1 and 500),
  status         text not null default 'active' check (status in ('active', 'complete', 'incomplete')),
  created_by     uuid references public.profiles (id),
  created_at     timestamptz not null default now(),
  completed_at   timestamptz,
  closed_reason  text,
  unique (site, service_date, seq),
  unique (site, code)
);
create index if not exists batches_date_idx on public.batches (service_date, status);

create table if not exists public.legs (
  id                 uuid primary key default gen_random_uuid(),
  batch_id           uuid not null references public.batches (id) on delete cascade,
  zone_id            smallint not null references public.zones (id),
  count_in           smallint not null check (count_in between 1 and 500),
  started_at         timestamptz not null,               -- metric time
  done_at            timestamptz,                        -- metric time
  server_started_at  timestamptz not null default now(),
  server_done_at     timestamptz,
  started_by         uuid references public.profiles (id),
  done_by            uuid references public.profiles (id),
  unique (batch_id, zone_id),
  constraint legs_time_order check (done_at is null or done_at >= started_at)
);
create index if not exists legs_open_idx on public.legs (zone_id) where done_at is null;

-- Append-only audit trail of every button press, including Undo.
create table if not exists public.tap_events (
  id          uuid primary key default gen_random_uuid(),
  seq         bigserial,                                 -- strict arrival order (Undo looks at the latest)
  tap_id      uuid not null unique,                      -- client-generated → idempotency
  batch_id    uuid references public.batches (id) on delete set null,   -- audit survives an Intro undo
  demo_id     uuid,                                      -- fk added below
  zone_id     smallint references public.zones (id),
  profile_id  uuid references public.profiles (id),
  action      text not null check (action in ('start', 'done', 'undo', 'to_demo', 'demo_start', 'demo_done')),
  client_ts   timestamptz,
  server_ts   timestamptz not null default clock_timestamp(),
  payload     jsonb not null default '{}'::jsonb,
  undone      boolean not null default false
);
create index if not exists tap_events_batch_idx on public.tap_events (batch_id, server_ts desc);
create index if not exists tap_events_demo_idx  on public.tap_events (demo_id, server_ts desc);

-- ---------------------------------------------------------------------------
-- Demo space (inside Zone 4)
-- ---------------------------------------------------------------------------
create table if not exists public.demos (
  id              uuid primary key default gen_random_uuid(),
  service_date    date not null,
  scheduled_at    timestamptz not null,
  host_id         uuid references public.profiles (id),
  started_at      timestamptz,
  done_at         timestamptz,
  host_headcount  smallint check (host_headcount between 0 and 1000),
  status          text not null default 'planned' check (status in ('planned', 'running', 'done', 'incomplete')),
  unique (service_date, scheduled_at)
);

alter table public.tap_events
  add constraint tap_events_demo_fk foreign key (demo_id) references public.demos (id) on delete set null;

-- "n visitors left this leg for the demo"
create table if not exists public.demo_departures (
  id            uuid primary key default gen_random_uuid(),
  leg_id        uuid not null references public.legs (id) on delete cascade,
  demo_id       uuid references public.demos (id) on delete set null,   -- null = outside any window
  n             smallint not null check (n > 0),
  at            timestamptz not null,
  tapped_by     uuid references public.profiles (id),
  tap_event_id  uuid references public.tap_events (id) on delete set null deferrable initially deferred
);
create index if not exists demo_departures_leg_idx  on public.demo_departures (leg_id);
create index if not exists demo_departures_demo_idx on public.demo_departures (demo_id);

-- ---------------------------------------------------------------------------
-- Notifications: one row per recipient; the Edge Function only sends.
-- ---------------------------------------------------------------------------
create table if not exists public.notify_queue (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text not null,
  tag         text,
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  error       text
);
create index if not exists notify_queue_unsent_idx on public.notify_queue (created_at) where sent_at is null;

create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions (profile_id);

-- Realtime: the phone subscribes to these (no-op where the publication does not exist, e.g. local tests)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.batches, public.legs, public.slots, public.demos, public.demo_departures;
  end if;
exception when duplicate_object then null;
end $$;
