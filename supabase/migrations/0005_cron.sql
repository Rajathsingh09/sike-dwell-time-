-- SIKE · 0005 · scheduled jobs (docs/02-design.html §9)
-- pg_cron runs in UTC. IST has no daylight saving, so the offsets below are fixed:
--   20:00 IST = 14:30 UTC (end-of-day close)      09:00 IST = 03:30 UTC (create today's demos)
-- Skipped silently where pg_cron is not installed (local test databases).

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron not available here — skipping schedules (fine for local tests)';
    return;
  end if;
  create extension if not exists pg_cron;

  perform cron.unschedule(jobid) from cron.job where jobname in ('sike-eod-close', 'sike-minute-tick', 'sike-demos-today');

  perform cron.schedule('sike-eod-close',   '30 14 * * *',   $job$ select public.eod_close() $job$);
  perform cron.schedule('sike-minute-tick', '* * * * *',     $job$ select public.minute_tick() $job$);
  perform cron.schedule('sike-demos-today', '30 3 * * 2-7',  $job$ select public.create_todays_demos() $job$);  -- Tue–Sun
end $$;

-- When the admin changes close_time in settings, the app calls this to move the close job.
create or replace function public.reschedule_eod_close() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_local time := (public.setting_text('close_time'))::time;
  v_utc   time := (('2000-01-01 ' || v_local::text)::timestamp at time zone public.site_tz() at time zone 'UTC')::time;
begin
  if not public.is_admin() then raise exception 'SIKE: admin only'; end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then return; end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'sike-eod-close';
  perform cron.schedule('sike-eod-close',
                        extract(minute from v_utc)::int || ' ' || extract(hour from v_utc)::int || ' * * *',
                        'select public.eod_close()');
end $$;
