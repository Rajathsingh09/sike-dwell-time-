-- SIKE · 0003 · views
-- The app never computes a metric itself; it reads these (docs/02-design.html §6).
-- security_invoker: the caller's RLS applies to the underlying tables.

-- One row per leg: TOE, ToT-in, effective count
create or replace view public.v_leg_metrics with (security_invoker = true) as
select l.id as leg_id, l.batch_id, l.zone_id, z.position, z.name as zone,
       l.count_in,
       l.count_in - coalesce((select sum(d.n) from public.demo_departures d where d.leg_id = l.id), 0)::int as effective_count,
       l.started_at, l.done_at, l.started_by, l.done_by,
       l.done_at - l.started_at                                                         as toe,
       l.started_at - lag(l.done_at) over (partition by l.batch_id order by z.position) as tot_in
from public.legs l
join public.zones z on z.id = l.zone_id;

-- One row per batch
create or replace view public.v_batch_metrics with (security_invoker = true) as
select b.id, b.code, b.service_date, b.status, b.age_band, b.initial_count, b.created_at, b.completed_at, b.closed_reason,
       count(m.leg_id)                                                                 as legs,
       sum(m.toe)                                                                      as sum_toe,
       sum(m.tot_in)                                                                   as sum_tot,
       max(m.done_at)    filter (where m.position = (select max(position) from public.zones))
     - min(m.started_at) filter (where m.position = 0)                                 as total_dwell,
       coalesce((select sum(d.n) from public.demo_departures d join public.legs l on l.id = d.leg_id where l.batch_id = b.id), 0)::int as departed_to_demo,
       bool_or((select true from public.tap_events e where e.batch_id = b.id and (e.payload ->> 'skew')::boolean)) as clock_skew
from public.batches b
left join public.v_leg_metrics m on m.batch_id = b.id
group by b.id;

-- One row per zone per day (complete and still-active batches; Incomplete excluded)
create or replace view public.v_zone_daily with (security_invoker = true) as
select b.service_date, m.zone_id, m.zone, m.position,
       count(m.toe)  as legs_done,
       avg(m.toe)    as avg_toe,
       avg(m.tot_in) as avg_tot_in,
       sum(m.effective_count) filter (where m.toe is not null) as visitors_through
from public.v_leg_metrics m
join public.batches b on b.id = m.batch_id
where b.status <> 'incomplete' and m.toe is not null
group by 1, 2, 3, 4;

-- One row per demo
create or replace view public.v_demo_metrics with (security_invoker = true) as
select d.id, d.service_date, d.scheduled_at, d.host_id, d.status, d.started_at, d.done_at,
       d.done_at - d.started_at                                                              as duration,
       coalesce((select sum(x.n) from public.demo_departures x where x.demo_id = d.id), 0)::int as attendance,
       d.host_headcount,
       (select jsonb_object_agg(z.name, s.n order by z.position)
          from (select l.zone_id, sum(x.n) as n
                  from public.demo_departures x join public.legs l on l.id = x.leg_id
                 where x.demo_id = d.id group by l.zone_id) s
          join public.zones z on z.id = s.zone_id)                                          as by_zone
from public.demos d;

-- What each zone's phone shows under "Heading to you" (S3 queue), oldest first
create or replace view public.v_zone_queue with (security_invoker = true) as
select nz.id as zone_id, nz.name as zone,
       b.id as batch_id, b.code, b.age_band,
       pl.id as prev_leg_id, pz.name as from_zone,
       case when pl.done_at is null then 'engaging' else 'in_transit' end as stage,
       pl.started_at, pl.done_at,
       pl.count_in - coalesce((select sum(d.n) from public.demo_departures d where d.leg_id = pl.id), 0)::int as effective_count,
       coalesce(pl.done_at, pl.started_at) as since
from public.legs pl
join public.zones pz on pz.id = pl.zone_id
join public.zones nz on nz.position = pz.position + 1
join public.batches b on b.id = pl.batch_id and b.status = 'active'
where not exists (select 1 from public.legs nl where nl.batch_id = pl.batch_id and nl.zone_id = nz.id)
order by since;

-- What each zone's phone shows under "Now engaging"
create or replace view public.v_engaging with (security_invoker = true) as
select l.zone_id, z.name as zone, b.id as batch_id, b.code, b.age_band, l.id as leg_id,
       l.count_in,
       l.count_in - coalesce((select sum(d.n) from public.demo_departures d where d.leg_id = l.id), 0)::int as effective_count,
       l.started_at, l.started_by
from public.legs l
join public.zones z on z.id = l.zone_id
join public.batches b on b.id = l.batch_id and b.status = 'active'
where l.done_at is null
order by l.started_at;

-- "On now": who holds each zone at this moment, and how
create or replace view public.v_on_now with (security_invoker = true) as
select z.id as zone_id, z.name as zone, z.position, h.profile_id, p.full_name, p.avatar_url, h.via
from public.zones z
cross join lateral public.zone_holders(z.id, now()) h
join public.profiles p on p.id = h.profile_id
union all
select null, 'Demo host', 99, d.profile_id, p.full_name, p.avatar_url, 'slot'
from (select distinct profile_id from public.slots
      where kind = 'demo_host' and status = 'approved' and starts_at <= now() and ends_at > now()) d
join public.profiles p on p.id = d.profile_id;

-- Roster rows with names, for S2 and S8
create or replace view public.v_slots with (security_invoker = true) as
select s.*, public.service_date_of(s.starts_at) as service_date,
       z.name as zone, z.position,
       p.full_name, p.avatar_url,
       public.display_name(s.approved_by) as approved_by_name
from public.slots s
left join public.zones z on z.id = s.zone_id
join public.profiles p on p.id = s.profile_id;

-- Unheld hours for a day (S8 amber cells): grid cells with no approved zone slot
create or replace function public.unheld_cells(p_date date)
returns table (zone_id smallint, zone text, cell_start timestamptz, cell_end timestamptz, covered_by uuid, via text)
language sql stable security definer set search_path = public as $$
  with grid as (
    select gs as cell_start, gs + make_interval(mins => public.setting_int('slot_minutes')) as cell_end
    from generate_series(public.local_ts(p_date, public.setting_text('open_time')),
                         public.local_ts(p_date, public.setting_text('close_time')) - make_interval(mins => public.setting_int('slot_minutes')),
                         make_interval(mins => public.setting_int('slot_minutes'))) gs)
  select z.id, z.name, g.cell_start, g.cell_end, h.profile_id, h.via
  from public.zones z cross join grid g
  left join lateral (select * from public.zone_holders(z.id, g.cell_start) limit 1) h on true
  where not exists (select 1 from public.slots s where s.kind = 'zone' and s.zone_id = z.id and s.status = 'approved'
                    and s.starts_at < g.cell_end and s.ends_at > g.cell_start)
  order by z.position, g.cell_start
$$;
