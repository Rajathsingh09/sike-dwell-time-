-- SIKE · 0002 · functions, rules and triggers
-- Everything the phone is not allowed to decide for itself lives here.
-- Rules R1–R11: docs/02-design.html §4.2 · holder resolution §4.3 · alerts §5

-- ---------------------------------------------------------------------------
-- Settings helpers
-- ---------------------------------------------------------------------------
create or replace function public.setting(p_key text) returns jsonb
language sql stable as $$ select value from public.app_settings where key = p_key $$;

create or replace function public.setting_text(p_key text) returns text
language sql stable as $$ select value #>> '{}' from public.app_settings where key = p_key $$;

create or replace function public.setting_int(p_key text) returns int
language sql stable as $$ select (value #>> '{}')::int from public.app_settings where key = p_key $$;

create or replace function public.site_tz() returns text
language sql stable as $$ select coalesce(public.setting_text('timezone'), 'Asia/Kolkata') $$;

create or replace function public.service_date_of(p_ts timestamptz) returns date
language sql stable as $$ select (p_ts at time zone public.site_tz())::date $$;

create or replace function public.local_ts(p_date date, p_time text) returns timestamptz
language sql stable as $$ select (p_date::text || ' ' || p_time)::timestamp at time zone public.site_tz() $$;

create or replace function public.fmt_hm(p_ts timestamptz) returns text
language sql stable as $$ select to_char(p_ts at time zone public.site_tz(), 'HH24:MI') $$;

-- ---------------------------------------------------------------------------
-- Who am I
-- ---------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid())
$$;

create or replace function public.email_domain_allowed(p_email text) returns boolean
language sql stable as $$
  select exists (
    select 1 from jsonb_array_elements_text(public.setting('allowed_domains')) d
    where lower(p_email) like '%@' || lower(d)
  )
$$;

create or replace function public.email_is_admin(p_email text) returns boolean
language sql stable as $$
  select exists (
    select 1 from jsonb_array_elements_text(public.setting('admin_emails')) e
    where lower(e) = lower(p_email)
  )
$$;

-- Sign-up gate (FR-02) + profile row (FR-03). Raising here aborts the sign-up.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.email_domain_allowed(new.email) then
    raise exception 'SIKE: use your Foundation Google account' using errcode = 'P0001';
  end if;
  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
    case when public.email_is_admin(new.email) then 'admin' else 'facilitator' end
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(excluded.full_name, public.profiles.full_name),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Non-admins may not change roles (their own or anyone's).
create or replace function public.protect_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role <> old.role and not public.is_admin() then
    raise exception 'SIKE: only an admin can change roles';
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role before update on public.profiles
  for each row execute function public.protect_profile_role();

-- ---------------------------------------------------------------------------
-- Roster: who holds a zone at a given moment (§4.3)
--   1. approved zone slots covering p_at, minus people on an approved break
--   2. if empty → holders of the previous zone (recursively, down to Intro), marked cover
--   3. if still empty → admins, marked fallback
-- ---------------------------------------------------------------------------
create or replace function public.zone_holders(p_zone int, p_at timestamptz default now())
returns table (profile_id uuid, via text)
language plpgsql stable security definer set search_path = public as $$
declare
  z   smallint := p_zone::smallint;
  pos smallint;
begin
  loop
    return query
      select distinct s.profile_id,
             case when z = p_zone then 'slot' else 'cover:' || z::text end
      from public.slots s
      where s.kind = 'zone' and s.zone_id = z and s.status = 'approved'
        and s.starts_at <= p_at and s.ends_at > p_at
        and not exists (
          select 1 from public.slots b
          where b.kind = 'break' and b.status = 'approved' and b.profile_id = s.profile_id
            and b.starts_at <= p_at and b.ends_at > p_at);
    if found then return; end if;
    select position into pos from public.zones where id = z;
    if pos is null or pos = 0 then exit; end if;
    select id into z from public.zones where position = pos - 1;
  end loop;
  return query select p.id, 'admin'::text from public.profiles p where p.role = 'admin';
end $$;

create or replace function public.demo_hosts(p_at timestamptz default now())
returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct profile_id from public.slots
  where kind = 'demo_host' and status = 'approved' and starts_at <= p_at and ends_at > p_at
$$;

-- R1: may the caller tap in this zone right now?
create or replace function public.can_tap_zone(p_zone int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or exists (select 1 from public.zone_holders(p_zone, now()) h where h.profile_id = auth.uid())
$$;

create or replace function public.can_host_demo() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or exists (select 1 from public.demo_hosts(now()) h where h = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Small helpers used by apply_tap
-- ---------------------------------------------------------------------------
create or replace function public.effective_count(p_leg uuid) returns int
language sql stable as $$
  select l.count_in - coalesce((select sum(d.n) from public.demo_departures d where d.leg_id = l.id), 0)
  from public.legs l where l.id = p_leg
$$;

-- Batch code DDMMM-NN, sequence per site per day (FR-08)
create or replace function public.next_batch_code(p_site text, p_date date, out o_seq smallint, out o_code text)
language plpgsql as $$
begin
  select coalesce(max(seq), 0) + 1 into o_seq from public.batches where site = p_site and service_date = p_date;
  o_code := upper(to_char(p_date, 'DDMon')) || '-' || lpad(o_seq::text, 2, '0');
end $$;

-- R7: metric time = client time unless it is more than skew_minutes from server time
create or replace function public.metric_ts(p_client timestamptz, out o_ts timestamptz, out o_skew boolean)
language plpgsql stable as $$
declare skew interval := make_interval(mins => coalesce(public.setting_int('skew_minutes'), 10));
begin
  if p_client is null then o_ts := now(); o_skew := false;
  elsif abs(extract(epoch from (now() - p_client))) > extract(epoch from skew) then o_ts := now(); o_skew := true;
  else o_ts := p_client; o_skew := false;
  end if;
end $$;

-- Which demo does a "to demo" tap at p_at belong to? (FR-25, D12)
-- Candidates: demos whose window opened (scheduled − departure_window) and is not yet closed (done_at is null or p_at ≤ done_at).
-- If several are open (a host forgot Done), the most recently opened wins.
create or replace function public.resolve_demo(p_at timestamptz) returns uuid
language sql stable as $$
  select d.id from public.demos d
  where d.service_date = public.service_date_of(p_at)
    and d.status <> 'incomplete'
    and p_at >= d.scheduled_at - make_interval(mins => coalesce(public.setting_int('departure_window_minutes'), 30))
    and (d.done_at is null or p_at <= d.done_at)
  order by d.scheduled_at desc
  limit 1
$$;

create or replace function public.display_name(p_profile uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(full_name, split_part(email, '@', 1)) from public.profiles where id = p_profile
$$;

-- ---------------------------------------------------------------------------
-- apply_tap — the only way batches, legs, departures and demos change (R1–R11)
-- ---------------------------------------------------------------------------
create or replace function public.apply_tap(
  p_tap_id     uuid,
  p_action     text,
  p_zone_id    int          default null,
  p_batch_id   uuid         default null,
  p_count      int          default null,
  p_age_band   text         default null,
  p_client_ts  timestamptz  default null,
  p_demo_id    uuid         default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_ts        timestamptz;
  v_skew      boolean;
  v_prev_ev   public.tap_events%rowtype;
  v_batch     public.batches%rowtype;
  v_leg       public.legs%rowtype;
  v_prev      public.legs%rowtype;
  v_demo      public.demos%rowtype;
  v_dep       public.demo_departures%rowtype;
  v_pos       smallint;
  v_maxpos    smallint;
  v_prev_zone smallint;
  v_site      text := coalesce(public.setting_text('site'), 'whitefield');
  v_max       int  := coalesce(public.setting_int('headcount_max'), 200);
  v_undo_s    int  := coalesce(public.setting_int('undo_seconds'), 60);
  v_seq       smallint;
  v_code      text;
  v_count     int;
  v_result    jsonb;
  v_event_id  uuid := gen_random_uuid();
  v_zone      public.zones%rowtype;
  v_undo_batch uuid;
begin
  if v_uid is null then
    raise exception 'SIKE: not signed in' using errcode = '28000';
  end if;
  if not public.is_staff() then
    raise exception 'SIKE: use your Foundation Google account' using errcode = '42501';
  end if;
  if p_tap_id is null then
    raise exception 'SIKE: tap_id is required';
  end if;

  -- R6 idempotency: a replayed tap returns the first result and changes nothing
  select * into v_prev_ev from public.tap_events where tap_id = p_tap_id;
  if found then
    return (v_prev_ev.payload -> 'result') || jsonb_build_object('replayed', true);
  end if;

  select o_ts, o_skew into v_ts, v_skew from public.metric_ts(p_client_ts);
  select max(position) into v_maxpos from public.zones;

  case p_action

  -- ------------------------------------------------------------------ start
  when 'start' then
    if p_zone_id is null then raise exception 'SIKE: zone_id is required'; end if;
    select * into v_zone from public.zones where id = p_zone_id;
    if not found then raise exception 'SIKE: unknown zone'; end if;
    if not public.can_tap_zone(p_zone_id) then
      raise exception 'SIKE: you do not hold % right now', v_zone.name using errcode = '42501';   -- R1
    end if;
    v_pos := v_zone.position;

    if v_pos = 0 then                                                                              -- R2
      if p_batch_id is not null then raise exception 'SIKE: Intro creates the batch; do not pass batch_id'; end if;
      if p_count is null or p_count < 1 or p_count > v_max then
        raise exception 'SIKE: head-count must be between 1 and %', v_max;
      end if;
      if p_age_band is null or not (public.setting('age_bands') ? p_age_band) then
        raise exception 'SIKE: choose an age band';
      end if;
      select o_seq, o_code into v_seq, v_code from public.next_batch_code(v_site, public.service_date_of(v_ts));
      insert into public.batches (code, service_date, seq, site, age_band, initial_count, created_by, created_at)
      values (v_code, public.service_date_of(v_ts), v_seq, v_site, p_age_band, p_count, v_uid, v_ts)
      returning * into v_batch;
      v_count := p_count;
    else                                                                                            -- R3
      if p_batch_id is null then raise exception 'SIKE: batch_id is required'; end if;
      select * into v_batch from public.batches where id = p_batch_id for update;
      if not found then raise exception 'SIKE: unknown batch'; end if;
      if v_batch.status <> 'active' then                                                            -- R8
        raise exception 'SIKE: batch % was closed (%)', v_batch.code, v_batch.status;
      end if;
      select * into v_leg from public.legs where batch_id = v_batch.id and zone_id = p_zone_id;
      if found then
        raise exception 'SIKE: batch % already started here by %', v_batch.code, public.display_name(v_leg.started_by);
      end if;
      select id into v_prev_zone from public.zones where position = v_pos - 1;
      select * into v_prev from public.legs where batch_id = v_batch.id and zone_id = v_prev_zone;
      if not found or v_prev.done_at is null then
        raise exception 'SIKE: % has not tapped Done for batch %', (select name from public.zones where id = v_prev_zone), v_batch.code;
      end if;
      v_count := coalesce(p_count, public.effective_count(v_prev.id));
      if v_count < 1 or v_count > v_max then
        raise exception 'SIKE: head-count must be between 1 and %', v_max;
      end if;
    end if;

    insert into public.legs (batch_id, zone_id, count_in, started_at, started_by)
    values (v_batch.id, p_zone_id, v_count, v_ts, v_uid)
    returning * into v_leg;

    v_result := jsonb_build_object('batch_id', v_batch.id, 'code', v_batch.code, 'leg_id', v_leg.id,
                                   'zone_id', p_zone_id, 'count', v_count, 'at', v_ts);

  -- ------------------------------------------------------------------- done
  when 'done' then
    if p_zone_id is null or p_batch_id is null then raise exception 'SIKE: zone_id and batch_id are required'; end if;
    select * into v_zone from public.zones where id = p_zone_id;
    if not public.can_tap_zone(p_zone_id) then
      raise exception 'SIKE: you do not hold % right now', v_zone.name using errcode = '42501';   -- R1
    end if;
    select * into v_batch from public.batches where id = p_batch_id for update;
    if not found then raise exception 'SIKE: unknown batch'; end if;
    if v_batch.status <> 'active' then raise exception 'SIKE: batch % was closed (%)', v_batch.code, v_batch.status; end if;
    select * into v_leg from public.legs where batch_id = p_batch_id and zone_id = p_zone_id for update;
    if not found then raise exception 'SIKE: batch % has not started in %', v_batch.code, v_zone.name; end if;   -- R4
    if v_leg.done_at is not null then raise exception 'SIKE: batch % is already done here', v_batch.code; end if;
    if v_ts < v_leg.started_at then v_ts := v_leg.started_at; end if;   -- clocks never run backwards

    update public.legs set done_at = v_ts, server_done_at = now(), done_by = v_uid where id = v_leg.id
    returning * into v_leg;

    if v_zone.position = v_maxpos then
      update public.batches set status = 'complete', completed_at = v_ts where id = v_batch.id;
    end if;
    v_result := jsonb_build_object('batch_id', v_batch.id, 'code', v_batch.code, 'leg_id', v_leg.id,
                                   'zone_id', p_zone_id, 'at', v_ts, 'complete', v_zone.position = v_maxpos);

  -- ---------------------------------------------------------------- to_demo
  when 'to_demo' then                                                                                -- R9
    if p_zone_id is null or p_batch_id is null then raise exception 'SIKE: zone_id and batch_id are required'; end if;
    if not public.can_tap_zone(p_zone_id) then raise exception 'SIKE: you do not hold this zone right now' using errcode = '42501'; end if;
    select * into v_batch from public.batches where id = p_batch_id for update;
    if not found or v_batch.status <> 'active' then raise exception 'SIKE: batch is not active'; end if;
    select * into v_leg from public.legs where batch_id = p_batch_id and zone_id = p_zone_id and done_at is null for update;
    if not found then raise exception 'SIKE: batch % is not engaging in this zone', v_batch.code; end if;
    if p_count is null or p_count < 1 or p_count > public.effective_count(v_leg.id) then
      raise exception 'SIKE: number leaving must be between 1 and %', public.effective_count(v_leg.id);
    end if;
    insert into public.demo_departures (leg_id, demo_id, n, at, tapped_by, tap_event_id)
    values (v_leg.id, coalesce(p_demo_id, public.resolve_demo(v_ts)), p_count, v_ts, v_uid, v_event_id)
    returning * into v_dep;
    v_result := jsonb_build_object('batch_id', v_batch.id, 'code', v_batch.code, 'leg_id', v_leg.id, 'departure_id', v_dep.id,
                                   'demo_id', v_dep.demo_id, 'n', p_count, 'effective', public.effective_count(v_leg.id), 'at', v_ts);

  -- --------------------------------------------------------------- demo_start
  when 'demo_start' then                                                                             -- R10
    if not public.can_host_demo() then raise exception 'SIKE: you are not the demo host right now' using errcode = '42501'; end if;
    if p_demo_id is not null then
      select * into v_demo from public.demos where id = p_demo_id for update;
    else
      select * into v_demo from public.demos
      where service_date = public.service_date_of(v_ts) and status = 'planned'
      order by abs(extract(epoch from (scheduled_at - v_ts))) limit 1
      for update;
    end if;
    if not found then raise exception 'SIKE: no planned demo to start'; end if;
    if v_demo.status <> 'planned' then raise exception 'SIKE: demo % is %', public.fmt_hm(v_demo.scheduled_at), v_demo.status; end if;
    update public.demos set started_at = v_ts, host_id = v_uid, status = 'running' where id = v_demo.id returning * into v_demo;

    -- D10: tell every current zone holder
    insert into public.notify_queue (profile_id, kind, title, body, tag, data)
    select distinct h.profile_id, 'demo_start',
           'Demo started · ' || public.fmt_hm(v_demo.scheduled_at),
           'expect "to demo" departures',
           'demo-' || replace(public.fmt_hm(v_demo.scheduled_at), ':', ''),
           jsonb_build_object('demo_id', v_demo.id)
    from public.zones z cross join lateral public.zone_holders(z.id, now()) h
    where h.via <> 'admin';
    v_result := jsonb_build_object('demo_id', v_demo.id, 'scheduled_at', v_demo.scheduled_at, 'at', v_ts);

  -- ---------------------------------------------------------------- demo_done
  when 'demo_done' then                                                                              -- R10
    if not public.can_host_demo() then raise exception 'SIKE: you are not the demo host right now' using errcode = '42501'; end if;
    if p_demo_id is not null then
      select * into v_demo from public.demos where id = p_demo_id for update;
    else
      select * into v_demo from public.demos where service_date = public.service_date_of(v_ts) and status = 'running'
      order by started_at limit 1 for update;
    end if;
    if not found or v_demo.status <> 'running' then raise exception 'SIKE: no running demo to finish'; end if;
    if v_ts < v_demo.started_at then v_ts := v_demo.started_at; end if;
    update public.demos set done_at = v_ts, status = 'done', host_headcount = coalesce(p_count, host_headcount)
    where id = v_demo.id returning * into v_demo;
    v_result := jsonb_build_object('demo_id', v_demo.id, 'at', v_ts, 'host_headcount', v_demo.host_headcount,
                                   'attendance', (select coalesce(sum(n), 0) from public.demo_departures where demo_id = v_demo.id));

  -- --------------------------------------------------------------------- undo
  when 'undo' then                                                                                   -- R5
    select * into v_prev_ev from public.tap_events e
    where e.profile_id = v_uid and not e.undone and e.action <> 'undo'
      and (   (p_batch_id is not null and e.batch_id = p_batch_id)
           or (p_demo_id  is not null and e.demo_id  = p_demo_id)
           or (p_batch_id is null and p_demo_id is null))
    order by e.seq desc limit 1 for update;
    if not found then raise exception 'SIKE: nothing to undo'; end if;
    v_undo_batch := v_prev_ev.batch_id;
    if v_prev_ev.server_ts < clock_timestamp() - make_interval(secs => v_undo_s) then
      raise exception 'SIKE: the % second Undo window has passed', v_undo_s;
    end if;
    -- the undone tap must still be the batch's latest tap (someone else may have moved it on)
    if v_prev_ev.batch_id is not null and exists (
         select 1 from public.tap_events e2 where e2.batch_id = v_prev_ev.batch_id and not e2.undone
           and e2.action <> 'undo' and e2.seq > v_prev_ev.seq) then
      raise exception 'SIKE: cannot undo — the batch has moved on';
    end if;

    case v_prev_ev.action
    when 'start' then
      select * into v_leg from public.legs where id = (v_prev_ev.payload #>> '{result,leg_id}')::uuid;
      if found then
        if (select position from public.zones where id = v_leg.zone_id) = 0 then
          -- Intro undo removes the whole batch; legs first so the alert trigger can still see the batch
          delete from public.legs where batch_id = v_leg.batch_id;
          delete from public.batches where id = v_leg.batch_id;
          v_undo_batch := null;
        else
          delete from public.legs where id = v_leg.id;
        end if;
      end if;
    when 'done' then
      update public.legs set done_at = null, server_done_at = null, done_by = null
      where id = (v_prev_ev.payload #>> '{result,leg_id}')::uuid;
      update public.batches set status = 'active', completed_at = null
      where id = v_prev_ev.batch_id and status = 'complete';
    when 'to_demo' then
      delete from public.demo_departures where id = (v_prev_ev.payload #>> '{result,departure_id}')::uuid;
    when 'demo_start' then
      update public.demos set started_at = null, host_id = null, status = 'planned' where id = v_prev_ev.demo_id and status = 'running';
    when 'demo_done' then
      update public.demos set done_at = null, host_headcount = null, status = 'running' where id = v_prev_ev.demo_id and status = 'done';
    else null;
    end case;

    update public.tap_events set undone = true where id = v_prev_ev.id;
    v_result := jsonb_build_object('undone_action', v_prev_ev.action, 'undone_tap_id', v_prev_ev.tap_id,
                                   'code', v_prev_ev.payload #>> '{result,code}',
                                   'batch_id', v_undo_batch, 'demo_id', v_prev_ev.demo_id, 'at', v_ts);
    p_batch_id := v_undo_batch;
    p_zone_id  := v_prev_ev.zone_id;
    p_demo_id  := v_prev_ev.demo_id;

  else
    raise exception 'SIKE: unknown action %', p_action;
  end case;

  insert into public.tap_events (id, tap_id, batch_id, demo_id, zone_id, profile_id, action, client_ts, payload)
  values (v_event_id, p_tap_id,
          coalesce(p_batch_id, (v_result ->> 'batch_id')::uuid),
          coalesce(p_demo_id,  (v_result ->> 'demo_id')::uuid),
          p_zone_id, v_uid, p_action, p_client_ts,
          jsonb_build_object('skew', v_skew, 'count', p_count, 'result', v_result));

  return v_result || jsonb_build_object('skew', v_skew);
end $$;

revoke all on function public.apply_tap(uuid, text, int, uuid, int, text, timestamptz, uuid) from public;
grant execute on function public.apply_tap(uuid, text, int, uuid, int, text, timestamptz, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Alerts: a change to a leg queues one notification per holder of the next zone
-- ---------------------------------------------------------------------------
create or replace function public.queue_batch_alerts() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_leg    public.legs%rowtype := coalesce(new, old);
  v_zone   public.zones%rowtype;
  v_next   public.zones%rowtype;
  v_batch  public.batches%rowtype;
  v_kind   text;
  v_body   text;
  v_count  int;
begin
  select * into v_zone from public.zones where id = v_leg.zone_id;
  select * into v_next from public.zones where position = v_zone.position + 1;
  if not found then return null; end if;                        -- Done at Zone 4: nobody to tell
  select * into v_batch from public.batches where id = v_leg.batch_id;
  if not found then return null; end if;                        -- batch deleted (Intro undo)
  v_count := public.effective_count(v_leg.id);

  if tg_op = 'INSERT' then
    v_kind := 'batch_start'; v_body := 'engaging at ' || v_zone.name;
  elsif tg_op = 'UPDATE' and old.done_at is null and new.done_at is not null then
    v_kind := 'batch_done';  v_body := 'heading to you';
  elsif tg_op = 'UPDATE' and old.done_at is not null and new.done_at is null then
    v_kind := 'undo';        v_body := 'alert withdrawn — still engaging at ' || v_zone.name;
  elsif tg_op = 'DELETE' then
    v_kind := 'undo';        v_body := 'alert withdrawn';
  else
    return null;
  end if;

  insert into public.notify_queue (profile_id, kind, title, body, tag, data)
  select h.profile_id, v_kind,
         'Batch ' || v_batch.code || ' · ' || coalesce(v_count, v_leg.count_in) || ' visitors',
         v_body, v_batch.code,
         jsonb_build_object('batch_id', v_batch.id, 'from_zone', v_zone.id, 'to_zone', v_next.id, 'via', h.via)
  from public.zone_holders(v_next.id, now()) h;
  return null;
end $$;

drop trigger if exists legs_queue_alerts on public.legs;
create trigger legs_queue_alerts
  after insert or update of done_at or delete on public.legs
  for each row execute function public.queue_batch_alerts();

-- ---------------------------------------------------------------------------
-- Slots: ownership, status, horizon, approval notifications
-- ---------------------------------------------------------------------------
create or replace function public.slots_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_admin   boolean := public.is_admin();
  v_horizon int     := coalesce(public.setting_int('booking_horizon_days'), 3);
  v_today   date    := public.service_date_of(now());
begin
  if tg_op = 'INSERT' then
    new.booked_by := coalesce(new.booked_by, auth.uid());
    if not v_admin then
      if new.profile_id <> auth.uid() then raise exception 'SIKE: you can only book for yourself'; end if;
      if new.is_cover then raise exception 'SIKE: only an admin marks cover'; end if;
      if new.kind in ('zone', 'demo_host') then
        new.status := 'pending';
        if public.service_date_of(new.starts_at) > v_today + v_horizon then
          raise exception 'SIKE: bookings open % days ahead', v_horizon;
        end if;
        if new.ends_at < now() then raise exception 'SIKE: that slot is in the past'; end if;
      else
        new.status := 'approved';                    -- breaks and leave need no approval (D9)
      end if;
    else
      if new.status = 'approved' then new.approved_by := coalesce(new.approved_by, auth.uid()); new.approved_at := now(); end if;
    end if;
    return new;
  end if;

  -- UPDATE
  if not v_admin then
    if old.profile_id <> auth.uid() then raise exception 'SIKE: not your slot'; end if;
    if new.status <> old.status and new.status <> 'cancelled' then
      raise exception 'SIKE: only an admin can approve or reject';
    end if;
    if (new.starts_at, new.ends_at, new.zone_id, new.kind, new.profile_id, new.is_cover)
       is distinct from (old.starts_at, old.ends_at, old.zone_id, old.kind, old.profile_id, old.is_cover) then
      raise exception 'SIKE: cancel and re-book, or ask an admin to move the slot';
    end if;
  else
    if new.status = 'approved' and old.status <> 'approved' then
      new.approved_by := auth.uid(); new.approved_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists slots_guard on public.slots;
create trigger slots_guard before insert or update on public.slots
  for each row execute function public.slots_guard();

create or replace function public.slots_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_what text;
begin
  v_what := coalesce((select name from public.zones where id = new.zone_id), initcap(replace(new.kind, '_', ' ')))
            || ' · ' || to_char(new.starts_at at time zone public.site_tz(), 'DD Mon HH24:MI');

  if tg_op = 'INSERT' and new.status = 'pending' then
    insert into public.notify_queue (profile_id, kind, title, body, tag, data)
    select p.id, 'booking_requested', 'Booking: ' || public.display_name(new.profile_id), v_what || ' — approve or reject',
           'book-' || new.id, jsonb_build_object('slot_id', new.id)
    from public.profiles p where p.role = 'admin';
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved', 'rejected') then
    insert into public.notify_queue (profile_id, kind, title, body, tag, data)
    values (new.profile_id, 'booking_' || new.status, v_what, 'your booking was ' || new.status,
            'book-' || new.id, jsonb_build_object('slot_id', new.id));
  end if;
  return null;
end $$;

drop trigger if exists slots_notify on public.slots;
create trigger slots_notify after insert or update of status on public.slots
  for each row execute function public.slots_notify();

-- ---------------------------------------------------------------------------
-- Scheduled work (pg_cron in 0005)
-- ---------------------------------------------------------------------------

-- 20:00 IST: open batches and demos become Incomplete (FR-19)
create or replace function public.eod_close() returns void
language sql security definer set search_path = public as $$
  update public.batches
     set status = 'incomplete', closed_reason = 'auto-close ' || public.setting_text('close_time') || ' IST'
   where service_date <= public.service_date_of(now()) and status = 'active';
  update public.demos
     set status = 'incomplete'
   where service_date <= public.service_date_of(now()) and status in ('planned', 'running');
$$;

-- Every minute: slot reminders (D11) and bookings still pending at their start (D14)
create or replace function public.minute_tick() returns void
language sql security definer set search_path = public as $$
  insert into public.notify_queue (profile_id, kind, title, body, tag, data)
  select s.profile_id, 'slot_reminder',
         coalesce(z.name, 'Demo host') || ' · ' || public.fmt_hm(s.starts_at),
         'your slot starts in ' || coalesce(public.setting_int('reminder_minutes'), 5) || ' minutes',
         'slot-' || s.id, jsonb_build_object('slot_id', s.id)
    from public.slots s left join public.zones z on z.id = s.zone_id
   where s.status = 'approved' and s.kind in ('zone', 'demo_host')
     and s.starts_at >  now() + make_interval(mins => coalesce(public.setting_int('reminder_minutes'), 5) - 1)
     and s.starts_at <= now() + make_interval(mins => coalesce(public.setting_int('reminder_minutes'), 5))
     and not exists (select 1 from public.notify_queue q where q.tag = 'slot-' || s.id and q.kind = 'slot_reminder');

  insert into public.notify_queue (profile_id, kind, title, body, tag, data)
  select a.id, 'pending_booking',
         'Pending: ' || public.display_name(s.profile_id) || ' · ' || coalesce(z.name, 'Demo host'),
         'starts ' || public.fmt_hm(s.starts_at) || ' — approve or reject',
         'pend-' || s.id, jsonb_build_object('slot_id', s.id)
    from public.slots s left join public.zones z on z.id = s.zone_id
         cross join public.profiles a
   where s.status = 'pending' and a.role = 'admin'
     and s.starts_at > now() - interval '1 minute' and s.starts_at <= now()
     and not exists (select 1 from public.notify_queue q where q.tag = 'pend-' || s.id and q.profile_id = a.id);
$$;

-- Each morning: today's demo rows from the timetable (FR-23). Skips closed weekdays.
create or replace function public.create_todays_demos(p_date date default public.service_date_of(now())) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_dow   int := extract(isodow from p_date);
  v_times jsonb;
  v_n     int := 0;
  t       text;
begin
  if public.setting('closed_isodows') @> to_jsonb(v_dow) then return 0; end if;
  v_times := case when v_dow in (6, 7) then public.setting('demo_times_weekend') else public.setting('demo_times_weekday') end;
  for t in select jsonb_array_elements_text(v_times) loop
    insert into public.demos (service_date, scheduled_at)
    values (p_date, public.local_ts(p_date, t))
    on conflict (service_date, scheduled_at) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
