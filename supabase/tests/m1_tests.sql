-- SIKE · M1 tests · run after local_harness.sql + migrations 0001–0005
-- Replays the worked example (docs/02-design.html §6.1) and the roster example (§4.3),
-- and checks every rule R1–R11 that can be checked without waiting.
-- Each check raises on failure; a clean run ends with "M1 TESTS PASSED".

\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.check(p_label text, p_ok boolean) returns void
language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'CHECK FAILED: %', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;

create or replace function pg_temp.check_eq(p_label text, p_actual anyelement, p_expected anyelement) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'CHECK FAILED: % — got %, expected %', p_label, p_actual, p_expected;
  end if;
  raise notice 'ok  % = %', p_label, p_actual;
end $$;

-- expects the statement to raise; returns the message
create or replace function pg_temp.expect_error(p_label text, p_sql text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'CHECK FAILED: % — expected an error, got none', p_label;
exception
  when others then
    if sqlerrm like 'CHECK FAILED%' then raise; end if;
    raise notice 'ok  % → refused: %', p_label, sqlerrm;
end $$;

create or replace function pg_temp.as_user(p_email text) returns void
language plpgsql as $$
declare v uuid;
begin
  select id into v from public.profiles where email = p_email;
  if v is null then raise exception 'no profile for %', p_email; end if;
  perform set_config('app.uid', v::text, false);
end $$;

create or replace function pg_temp.uid_of(p_email text) returns uuid
language sql as $$ select id from public.profiles where email = p_email $$;

-- ---------------------------------------------------------------------------
begin;

-- Test settings: the worked example uses fixed clock times, so the skew guard must not fire.
update public.app_settings set value = '100000' where key = 'skew_minutes';
update public.app_settings set value = '["admin@paramfoundation.org"]' where key = 'admin_emails';

-- 1. Sign-up gate + profiles ------------------------------------------------
insert into auth.users (email, raw_user_meta_data) values
  ('admin@paramfoundation.org', '{"full_name":"Admin"}'),
  ('a@paramfoundation.org',     '{"full_name":"Facilitator A"}'),
  ('b@paramfoundation.org',     '{"full_name":"Facilitator B"}'),
  ('c@paraminnovation.org',     '{"full_name":"Facilitator C"}'),
  ('d@paramfoundation.org',     '{"full_name":"Facilitator D"}'),
  ('e@paramfoundation.org',     '{"full_name":"Facilitator E"}');

select pg_temp.check_eq('profiles created', (select count(*) from public.profiles), 6::bigint);
select pg_temp.check_eq('admin role from admin_emails', (select role from public.profiles where email = 'admin@paramfoundation.org'), 'admin');
select pg_temp.check_eq('facilitator role default', (select role from public.profiles where email = 'a@paramfoundation.org'), 'facilitator');
select pg_temp.expect_error('FR-02 non-Foundation domain refused',
  $q$ insert into auth.users (email) values ('someone@gmail.com') $q$);
select pg_temp.check_eq('no profile for refused sign-up', (select count(*) from public.profiles where email like '%gmail%'), 0::bigint);

-- 2. Roster example (§4.3) ---------------------------------------------------
select pg_temp.as_user('admin@paramfoundation.org');
create temp table t as select public.service_date_of(now()) as today;

-- admin creates the approved roster
insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at, status)
select 'zone', z, pg_temp.uid_of(who || '@' || dom), public.local_ts((select today from t), s), public.local_ts((select today from t), e), 'approved'
from (values
  (0,'a','paramfoundation.org','09:00','12:00'), (0,'b','paramfoundation.org','12:00','15:00'), (0,'c','paraminnovation.org','15:00','18:00'), (0,'a','paramfoundation.org','18:00','20:00'),
  (1,'b','paramfoundation.org','09:00','12:00'), (1,'c','paraminnovation.org','12:00','15:00'), (1,'d','paramfoundation.org','15:00','18:00'), (1,'b','paramfoundation.org','18:00','20:00'),
  (2,'c','paraminnovation.org','09:00','12:00'), (2,'d','paramfoundation.org','12:00','15:00'), (2,'a','paramfoundation.org','15:00','18:00'),
  (3,'d','paramfoundation.org','09:00','12:00'), (3,'a','paramfoundation.org','12:00','15:00'), (3,'b','paramfoundation.org','15:00','18:00'), (3,'d','paramfoundation.org','18:00','20:00')
) v(z, who, dom, s, e);

-- E on leave, D's break, demo hosts
insert into public.slots (kind, profile_id, starts_at, ends_at, status) values
  ('leave',     pg_temp.uid_of('e@paramfoundation.org'), public.local_ts((select today from t),'00:00'), public.local_ts((select today from t),'23:59'), 'approved'),
  ('break',     pg_temp.uid_of('d@paramfoundation.org'), public.local_ts((select today from t),'13:00'), public.local_ts((select today from t),'13:30'), 'approved'),
  ('demo_host', pg_temp.uid_of('c@paraminnovation.org'), public.local_ts((select today from t),'11:00'), public.local_ts((select today from t),'11:30'), 'approved'),
  ('demo_host', pg_temp.uid_of('d@paramfoundation.org'), public.local_ts((select today from t),'14:00'), public.local_ts((select today from t),'14:30'), 'approved'),
  ('demo_host', pg_temp.uid_of('b@paramfoundation.org'), public.local_ts((select today from t),'17:00'), public.local_ts((select today from t),'17:30'), 'approved');

-- C books Zone 2 18–20 tomorrow herself → must become pending, admins notified
select pg_temp.as_user('c@paraminnovation.org');
insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at, status)
values ('zone', 2, pg_temp.uid_of('c@paraminnovation.org'), public.local_ts((select today from t) + 1,'18:00'), public.local_ts((select today from t) + 1,'20:00'), 'approved');
select pg_temp.check_eq('FR-05 self-booking forced to pending',
  (select status from public.slots where zone_id = 2 and profile_id = pg_temp.uid_of('c@paraminnovation.org') and starts_at = public.local_ts((select today from t) + 1,'18:00')), 'pending');
select pg_temp.check('booking_requested queued for admin',
  exists (select 1 from public.notify_queue where kind = 'booking_requested' and profile_id = pg_temp.uid_of('admin@paramfoundation.org')));
select pg_temp.expect_error('booking beyond 3-day horizon refused',
  $q$ insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at)
      values ('zone', 1, pg_temp.uid_of('c@paraminnovation.org'), now() + interval '5 days', now() + interval '5 days 1 hour') $q$);
select pg_temp.expect_error('facilitator cannot approve own booking',
  $q$ update public.slots set status = 'approved' where profile_id = pg_temp.uid_of('c@paraminnovation.org') and status = 'pending' $q$);
select pg_temp.expect_error('facilitator cannot book for someone else',
  $q$ insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at)
      values ('zone', 1, pg_temp.uid_of('a@paramfoundation.org'), now(), now() + interval '1 hour') $q$);

-- holder resolution
select pg_temp.check_eq('zone_holders Z2 @10:24 = C (slot)',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(2, public.local_ts((select today from t),'10:24'))),
  array['Facilitator C/slot']);
select pg_temp.check_eq('zone_holders Z4 @10:24 = D via cover:3 (E on leave)',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(4, public.local_ts((select today from t),'10:24'))),
  array['Facilitator D/cover:3']);
select pg_temp.check_eq('zone_holders Z2 @13:10 = C via cover:1 (D on break)',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(2, public.local_ts((select today from t),'13:10'))),
  array['Facilitator C/cover:1']);
select pg_temp.check_eq('zone_holders Z2 @13:40 = D again (break over)',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(2, public.local_ts((select today from t),'13:40'))),
  array['Facilitator D/slot']);
select pg_temp.check_eq('zone_holders Z2 @18:30 today = unheld → Z1 holder B via cover:1',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(2, public.local_ts((select today from t),'18:30'))),
  array['Facilitator B/cover:1']);
select pg_temp.check_eq('zone_holders Z2 @18:30 tomorrow = pending booking does not count → admins',
  (select array_agg(via) from public.zone_holders(2, public.local_ts((select today from t) + 1,'18:30'))), array['admin']);
select pg_temp.check_eq('zone_holders Intro @08:00 (before opening) = admins',
  (select array_agg(via) from public.zone_holders(0, public.local_ts((select today from t),'08:00'))), array['admin']);
select pg_temp.check_eq('unheld_cells: Z4 has 11 unheld hours',
  (select count(*) from public.unheld_cells((select today from t)) where zone_id = 4), 11::bigint);

-- admin approves C's booking → C notified
select pg_temp.as_user('admin@paramfoundation.org');
update public.slots set status = 'approved' where status = 'pending' and profile_id = pg_temp.uid_of('c@paraminnovation.org');
select pg_temp.check('approved_by recorded', exists (select 1 from public.slots where approved_by = pg_temp.uid_of('admin@paramfoundation.org') and approved_at is not null and zone_id = 2 and starts_at = public.local_ts((select today from t) + 1,'18:00')));
select pg_temp.check('booking_approved queued for C', exists (select 1 from public.notify_queue where kind = 'booking_approved' and profile_id = pg_temp.uid_of('c@paraminnovation.org')));
select pg_temp.check_eq('zone_holders Z2 @18:30 tomorrow now = C (slot)',
  (select array_agg(public.display_name(profile_id) || '/' || via) from public.zone_holders(2, public.local_ts((select today from t) + 1,'18:30'))),
  array['Facilitator C/slot']);

-- 3. Demos for today ---------------------------------------------------------
select pg_temp.check_eq('create_todays_demos count for today',
  public.create_todays_demos((select today from t)),
  (case extract(isodow from (select today from t)) when 1 then 0 when 6 then 5 when 7 then 5 else 3 end)::int);
select pg_temp.check_eq('create_todays_demos is idempotent', public.create_todays_demos((select today from t)), 0);
insert into public.demos (service_date, scheduled_at) values ((select today from t), public.local_ts((select today from t),'11:00')) on conflict do nothing;

-- 4. Worked example (§6.1) ---------------------------------------------------
-- Tapping needs holders covering *now*, so give the example team whole-day slots (admin).
insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at, status)
select 'zone', z, pg_temp.uid_of(e), public.local_ts((select today from t),'00:00'), public.local_ts((select today from t),'23:59'), 'approved'
from (values (0,'a@paramfoundation.org'), (1,'b@paramfoundation.org'), (2,'c@paraminnovation.org'), (3,'d@paramfoundation.org')) v(z, e);
insert into public.slots (kind, profile_id, starts_at, ends_at, status)
values ('demo_host', pg_temp.uid_of('c@paraminnovation.org'), public.local_ts((select today from t),'00:00'), public.local_ts((select today from t),'23:59'), 'approved');

create temp table ex (k text primary key, v text);
-- Intro start
select pg_temp.as_user('a@paramfoundation.org');
insert into ex select 'start0', public.apply_tap('00000000-0000-0000-0000-000000000001', 'start', 0, null, 24, '10–15', public.local_ts((select today from t),'10:02:10'))::text;
insert into ex select 'batch_id', (v::jsonb ->> 'batch_id') from ex where k = 'start0';
select pg_temp.check_eq('FR-08 batch code', (select v::jsonb ->> 'code' from ex where k = 'start0'), upper(to_char((select today from t), 'DDMon')) || '-01');

-- R6 idempotency
select pg_temp.check('R6 replayed tap returns same batch',
  (public.apply_tap('00000000-0000-0000-0000-000000000001', 'start', 0, null, 24, '10–15', public.local_ts((select today from t),'10:02:10')) ->> 'batch_id') = (select v from ex where k = 'batch_id'));
select pg_temp.check_eq('R6 no duplicate leg', (select count(*) from public.legs where batch_id = (select v::uuid from ex where k = 'batch_id')), 1::bigint);

-- R3: Zone 2 cannot start before Zone 1 is done
select pg_temp.as_user('c@paraminnovation.org');
select pg_temp.expect_error('R3 Zone 2 start refused before Zone 1 Done',
  format($q$ select public.apply_tap(gen_random_uuid(), 'start', 2, %L, null, null, now()) $q$, (select v from ex where k = 'batch_id')));
-- R1: E holds nothing
select pg_temp.as_user('e@paramfoundation.org');
select pg_temp.expect_error('R1 E (no slot) cannot tap in Zone 1',
  format($q$ select public.apply_tap(gen_random_uuid(), 'start', 1, %L, null, null, now()) $q$, (select v from ex where k = 'batch_id')));
-- R2 validation
select pg_temp.as_user('a@paramfoundation.org');
select pg_temp.expect_error('R2 head-count 0 refused', $q$ select public.apply_tap(gen_random_uuid(), 'start', 0, null, 0, '10–15', now()) $q$);
select pg_temp.expect_error('R2 unknown age band refused', $q$ select public.apply_tap(gen_random_uuid(), 'start', 0, null, 5, 'seniors', now()) $q$);

-- Intro done → B alerted twice
select public.apply_tap(gen_random_uuid(), 'done', 0, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:10:40'));
select pg_temp.check_eq('alerts to Zone 1 holder B: start + done',
  (select array_agg(kind order by created_at) from public.notify_queue where profile_id = pg_temp.uid_of('b@paramfoundation.org') and tag = (select v::jsonb ->> 'code' from ex where k = 'start0')),
  array['batch_start', 'batch_done']);
select pg_temp.check('alert body says heading to you',
  exists (select 1 from public.notify_queue where kind = 'batch_done' and body = 'heading to you' and title like 'Batch %-01 · 24 visitors'));

-- Zone 1
select pg_temp.as_user('b@paramfoundation.org');
select public.apply_tap(gen_random_uuid(), 'start', 1, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:11:35'));
select pg_temp.check_eq('Zone 1 count pre-filled 24', (select count_in from public.legs where batch_id = (select v::uuid from ex where k = 'batch_id') and zone_id = 1), 24::smallint);
select public.apply_tap(gen_random_uuid(), 'done', 1, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:23:05'));

-- Zone 2 with count adjusted to 22, 12 leave for the demo at 10:31
select pg_temp.as_user('c@paraminnovation.org');
select public.apply_tap(gen_random_uuid(), 'start', 2, (select v::uuid from ex where k = 'batch_id'), 22, null, public.local_ts((select today from t),'10:24:20'));
select pg_temp.expect_error('R9 to_demo more than effective refused',
  format($q$ select public.apply_tap(gen_random_uuid(), 'to_demo', 2, %L, 23, null, now()) $q$, (select v from ex where k = 'batch_id')));
insert into ex select 'todemo', public.apply_tap('00000000-0000-0000-0000-000000000002', 'to_demo', 2, (select v::uuid from ex where k = 'batch_id'), 12, null, public.local_ts((select today from t),'10:31:00'))::text;
select pg_temp.check_eq('effective count after departure', (select (v::jsonb ->> 'effective')::int from ex where k = 'todemo'), 10);
select pg_temp.check_eq('departure resolved to the 11:00 demo',
  (select public.fmt_hm(d.scheduled_at) from public.demo_departures x join public.demos d on d.id = x.demo_id where x.tapped_by = pg_temp.uid_of('c@paraminnovation.org')), '11:00');
select public.apply_tap(gen_random_uuid(), 'done', 2, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:33:50'));

-- Zone 3: pre-fill must be the effective 10
select pg_temp.as_user('d@paramfoundation.org');
select public.apply_tap(gen_random_uuid(), 'start', 3, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:34:30'));
select pg_temp.check_eq('FR-10 Zone 3 pre-filled with effective 10', (select count_in from public.legs where batch_id = (select v::uuid from ex where k = 'batch_id') and zone_id = 3), 10::smallint);
select public.apply_tap(gen_random_uuid(), 'done', 3, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:46:15'));

-- Zone 4 by the admin (E is on leave; admin may tap anywhere)
select pg_temp.as_user('admin@paramfoundation.org');
select public.apply_tap(gen_random_uuid(), 'start', 4, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:47:25'));
select public.apply_tap(gen_random_uuid(), 'done', 4, (select v::uuid from ex where k = 'batch_id'), null, null, public.local_ts((select today from t),'10:58:05'));

-- Metrics
select pg_temp.check_eq('batch complete', (select status from public.batches where id = (select v::uuid from ex where k = 'batch_id')), 'complete');
select pg_temp.check_eq('ΣTOE = 51:55', (select sum_toe from public.v_batch_metrics where id = (select v::uuid from ex where k = 'batch_id')), interval '51 minutes 55 seconds');
select pg_temp.check_eq('ΣToT = 04:00', (select sum_tot from public.v_batch_metrics where id = (select v::uuid from ex where k = 'batch_id')), interval '4 minutes');
select pg_temp.check_eq('total dwell = 55:55', (select total_dwell from public.v_batch_metrics where id = (select v::uuid from ex where k = 'batch_id')), interval '55 minutes 55 seconds');
select pg_temp.check('identity ΣTOE + ΣToT = total dwell',
  (select sum_toe + sum_tot = total_dwell from public.v_batch_metrics where id = (select v::uuid from ex where k = 'batch_id')));
select pg_temp.check_eq('departed_to_demo = 12', (select departed_to_demo from public.v_batch_metrics where id = (select v::uuid from ex where k = 'batch_id')), 12);
select pg_temp.check_eq('per-leg TOE', (select array_agg(toe::text order by position) from public.v_leg_metrics where batch_id = (select v::uuid from ex where k = 'batch_id')),
  array['00:08:30', '00:11:30', '00:09:30', '00:11:45', '00:10:40']);
select pg_temp.check_eq('per-leg ToT-in', (select array_agg(coalesce(tot_in::text, '-') order by position) from public.v_leg_metrics where batch_id = (select v::uuid from ex where k = 'batch_id')),
  array['-', '00:00:55', '00:01:15', '00:00:40', '00:01:10']);
select pg_temp.check_eq('effective counts 24,24,10,10,10', (select array_agg(effective_count order by position) from public.v_leg_metrics where batch_id = (select v::uuid from ex where k = 'batch_id')),
  array[24, 24, 10, 10, 10]);
select pg_temp.check_eq('v_zone_daily Zone 2 avg TOE', (select avg_toe from public.v_zone_daily where zone_id = 2 and service_date = (select today from t)), interval '9 minutes 30 seconds');
select pg_temp.check_eq('no alert after Zone 4 Done', (select count(*) from public.notify_queue where tag = (select v::jsonb ->> 'code' from ex where k = 'start0') and data ->> 'from_zone' = '4'), 0::bigint);

-- 5. Demo host -----------------------------------------------------------------
select pg_temp.as_user('c@paraminnovation.org');
insert into ex select 'demo_start', public.apply_tap(gen_random_uuid(), 'demo_start', null, null, null, null, public.local_ts((select today from t),'11:00:00'))::text;
select pg_temp.check_eq('demo_start picked the 11:00 demo', (select public.fmt_hm((v::jsonb ->> 'scheduled_at')::timestamptz) from ex where k = 'demo_start'), '11:00');
select pg_temp.check('D10 demo_start broadcast to zone holders', (select count(distinct profile_id) from public.notify_queue where kind = 'demo_start') >= 4);
insert into ex select 'demo_done', public.apply_tap(gen_random_uuid(), 'demo_done', null, null, 30, null, public.local_ts((select today from t),'11:24:00'))::text;
select pg_temp.check_eq('demo attendance = 12 (sum of to-demo)', (select attendance from public.v_demo_metrics where id = (select (v::jsonb ->> 'demo_id')::uuid from ex where k = 'demo_done')), 12);
select pg_temp.check_eq('demo duration 24:00', (select duration from public.v_demo_metrics where id = (select (v::jsonb ->> 'demo_id')::uuid from ex where k = 'demo_done')), interval '24 minutes');
select pg_temp.check_eq('demo host head-count 30', (select host_headcount from public.v_demo_metrics where id = (select (v::jsonb ->> 'demo_id')::uuid from ex where k = 'demo_done')), 30::smallint);
select pg_temp.check_eq('demo by_zone', (select by_zone from public.v_demo_metrics where id = (select (v::jsonb ->> 'demo_id')::uuid from ex where k = 'demo_done')), '{"Zone 2": 12}'::jsonb);
select pg_temp.as_user('e@paramfoundation.org');
select pg_temp.expect_error('R10 non-host cannot start a demo', $q$ select public.apply_tap(gen_random_uuid(), 'demo_start') $q$);

-- 6. Undo ------------------------------------------------------------------------
select pg_temp.as_user('a@paramfoundation.org');
insert into ex select 'b2', public.apply_tap(gen_random_uuid(), 'start', 0, null, 10, 'adults', now())::text;
select pg_temp.check_eq('second batch code -02', (select v::jsonb ->> 'code' from ex where k = 'b2'), upper(to_char((select today from t), 'DDMon')) || '-02');
select pg_temp.check('B alerted about batch 2', exists (select 1 from public.notify_queue where tag like '%-02' and kind = 'batch_start'));
select public.apply_tap(gen_random_uuid(), 'undo', null, (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b2'));
select pg_temp.check_eq('R5 undo of Intro start deleted the batch', (select count(*) from public.batches where id = (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b2')), 0::bigint);
select pg_temp.check('undo alert withdrawn queued', exists (select 1 from public.notify_queue where tag like '%-02' and kind = 'undo'));
select pg_temp.check_eq('undo event marked undone (audit kept, batch_id nulled)', (select undone from public.tap_events where batch_id is null and action = 'start' and payload #>> '{result,code}' like '%-02'), true);

-- undo window: shrink to 0 seconds and try again
update public.app_settings set value = '0' where key = 'undo_seconds';
insert into ex select 'b3', public.apply_tap(gen_random_uuid(), 'start', 0, null, 8, 'mixed', now() - interval '2 seconds')::text;
select pg_temp.expect_error('R5 undo refused after the window',
  format($q$ select public.apply_tap(gen_random_uuid(), 'undo', null, %L) $q$, (select v::jsonb ->> 'batch_id' from ex where k = 'b3')));
update public.app_settings set value = '60' where key = 'undo_seconds';
select pg_temp.as_user('b@paramfoundation.org');
select pg_temp.expect_error('R5 undo by someone else refused',
  format($q$ select public.apply_tap(gen_random_uuid(), 'undo', null, %L) $q$, (select v::jsonb ->> 'batch_id' from ex where k = 'b3')));

-- done then undo done
select pg_temp.as_user('a@paramfoundation.org');
select public.apply_tap(gen_random_uuid(), 'done', 0, (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b3'), null, null, now());
select public.apply_tap(gen_random_uuid(), 'undo', null, (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b3'));
select pg_temp.check('undo of Done reopened the leg', (select done_at is null from public.legs where batch_id = (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b3') and zone_id = 0));

-- R8: closed batch refuses taps (batch 3 stays open → EOD closes it)
select public.eod_close();
select pg_temp.check_eq('FR-19 open batch → incomplete', (select status from public.batches where id = (select (v::jsonb ->> 'batch_id')::uuid from ex where k = 'b3')), 'incomplete');
select pg_temp.check_eq('completed batch untouched', (select status from public.batches where id = (select v::uuid from ex where k = 'batch_id')), 'complete');
select pg_temp.check_eq('planned demos → incomplete', (select count(*) from public.demos where service_date = (select today from t) and status = 'planned'), 0::bigint);
select pg_temp.expect_error('R8 tap on incomplete batch refused',
  format($q$ select public.apply_tap(gen_random_uuid(), 'done', 0, %L, null, null, now()) $q$, (select v::jsonb ->> 'batch_id' from ex where k = 'b3')));
select pg_temp.check_eq('v_zone_daily excludes the incomplete batch',
  (select legs_done from public.v_zone_daily where zone_id = 0 and service_date = (select today from t)), 1::bigint);

-- 7. minute_tick: reminders and pending-at-start --------------------------------
select pg_temp.as_user('admin@paramfoundation.org');
insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at, status)
values ('zone', 1, pg_temp.uid_of('a@paramfoundation.org'), now() + interval '4 minutes 30 seconds', now() + interval '1 hour', 'approved');
insert into public.slots (kind, zone_id, profile_id, starts_at, ends_at, status)
values ('zone', 3, pg_temp.uid_of('b@paramfoundation.org'), now() - interval '10 seconds', now() + interval '1 hour', 'pending');
select public.minute_tick();
select pg_temp.check('D11 slot reminder queued for A', exists (select 1 from public.notify_queue where kind = 'slot_reminder' and profile_id = pg_temp.uid_of('a@paramfoundation.org')));
select pg_temp.check('D14 pending-at-start queued for admin', exists (select 1 from public.notify_queue where kind = 'pending_booking' and profile_id = pg_temp.uid_of('admin@paramfoundation.org')));
select public.minute_tick();
select pg_temp.check_eq('minute_tick does not duplicate reminders', (select count(*) from public.notify_queue where kind = 'slot_reminder'), 1::bigint);

-- 8. RLS smoke test as the authenticated role --------------------------------------
select pg_temp.as_user('a@paramfoundation.org');
set role authenticated;
select pg_temp.check('RLS: staff can read batches', (select count(*) from public.batches) >= 1);
select pg_temp.check('RLS: staff can read the queue view', (select count(*) from public.v_zone_queue) >= 0);
select pg_temp.expect_error('RLS: no direct insert into batches', $q$ insert into public.batches (code, service_date, seq, age_band, initial_count) values ('X', current_date, 99, 'mixed', 1) $q$);
select pg_temp.expect_error('RLS: no direct insert into legs', $q$ insert into public.legs (batch_id, zone_id, count_in, started_at) select id, 1, 1, now() from public.batches limit 1 $q$);
select pg_temp.check_eq('RLS: facilitator sees no notify_queue rows', (select count(*) from public.notify_queue), 0::bigint);
select pg_temp.expect_error('RLS: facilitator cannot change own role', $q$ update public.profiles set role = 'admin' where id = auth.uid() $q$);
reset role;

-- 9. On-now view and queue view shapes ----------------------------------------------
select pg_temp.check('v_on_now returns every zone', (select count(distinct zone_id) from public.v_on_now where zone_id is not null) = 5);
select pg_temp.check('v_slots carries names', exists (select 1 from public.v_slots where full_name = 'Facilitator C' and zone = 'Zone 2'));

rollback;
\echo M1 TESTS PASSED
