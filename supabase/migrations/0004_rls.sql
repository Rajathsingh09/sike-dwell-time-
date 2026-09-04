-- SIKE · 0004 · row-level security (docs/02-design.html §8.2)
-- Batches, legs, tap_events, demo_departures and demos change only through apply_tap (security definer).

alter table public.app_settings        enable row level security;
alter table public.profiles            enable row level security;
alter table public.zones               enable row level security;
alter table public.slots               enable row level security;
alter table public.batches             enable row level security;
alter table public.legs                enable row level security;
alter table public.tap_events          enable row level security;
alter table public.demos               enable row level security;
alter table public.demo_departures     enable row level security;
alter table public.notify_queue        enable row level security;
alter table public.push_subscriptions  enable row level security;

-- app_settings: staff read, admin write
drop policy if exists settings_read  on public.app_settings;
drop policy if exists settings_admin on public.app_settings;
create policy settings_read  on public.app_settings for select using (public.is_staff());
create policy settings_admin on public.app_settings for all    using (public.is_admin()) with check (public.is_admin());

-- profiles: staff read all; update own row (role change blocked by trigger)
drop policy if exists profiles_read       on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_read       on public.profiles for select using (public.is_staff());
create policy profiles_update_own on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- zones: staff read
drop policy if exists zones_read on public.zones;
create policy zones_read on public.zones for select using (public.is_staff());

-- slots: staff read all; own insert/update (trigger slots_guard enforces the details); admin everything
drop policy if exists slots_read       on public.slots;
drop policy if exists slots_insert_own on public.slots;
drop policy if exists slots_update_own on public.slots;
drop policy if exists slots_admin      on public.slots;
create policy slots_read       on public.slots for select using (public.is_staff());
create policy slots_insert_own on public.slots for insert with check (profile_id = auth.uid());
create policy slots_update_own on public.slots for update using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy slots_admin      on public.slots for all    using (public.is_admin()) with check (public.is_admin());

-- batches / legs / tap_events / demo_departures: staff read; admin may correct status or delete
drop policy if exists batches_read  on public.batches;
drop policy if exists batches_admin on public.batches;
create policy batches_read  on public.batches for select using (public.is_staff());
create policy batches_admin on public.batches for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists batches_admin_delete on public.batches;
create policy batches_admin_delete on public.batches for delete using (public.is_admin());

drop policy if exists legs_read  on public.legs;
drop policy if exists legs_admin on public.legs;
create policy legs_read  on public.legs for select using (public.is_staff());
create policy legs_admin on public.legs for delete using (public.is_admin());

drop policy if exists tap_events_read on public.tap_events;
create policy tap_events_read on public.tap_events for select using (public.is_staff());

drop policy if exists demo_departures_read  on public.demo_departures;
drop policy if exists demo_departures_admin on public.demo_departures;
create policy demo_departures_read  on public.demo_departures for select using (public.is_staff());
create policy demo_departures_admin on public.demo_departures for update using (public.is_admin()) with check (public.is_admin());

-- demos: staff read; admin manages the timetable rows
drop policy if exists demos_read  on public.demos;
drop policy if exists demos_admin on public.demos;
create policy demos_read  on public.demos for select using (public.is_staff());
create policy demos_admin on public.demos for all using (public.is_admin()) with check (public.is_admin());

-- notify_queue: admins may read; nobody writes directly (triggers + cron; Edge Function uses the service role)
drop policy if exists notify_admin_read on public.notify_queue;
create policy notify_admin_read on public.notify_queue for select using (public.is_admin());

-- push_subscriptions: own rows only
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- Grants (Supabase: authenticated role)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant usage on schema public to authenticated;
    grant select on all tables in schema public to authenticated;
    grant insert, update on public.slots, public.push_subscriptions, public.profiles to authenticated;
    grant delete on public.push_subscriptions to authenticated;
    grant update on public.app_settings, public.batches, public.demos, public.demo_departures to authenticated;
    grant delete on public.batches, public.legs to authenticated;
    grant execute on all functions in schema public to authenticated;
  end if;
end $$;
