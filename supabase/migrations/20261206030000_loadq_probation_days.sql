-- Probation pie, version C (Thomas, 2026-12-06): how a new driver spent each day of probation.
-- Each day from signup (Toronto calendar day) to today, up to the probation end, is one of:
--   departed  — at least one departure that day (loading_history, end_reason 'departed')
--   at_lot    — at the lot (GPS lot visit, or on a line) but no departure
--   absent    — neither (today is never "absent": with nothing yet, it stays with the days to come)
--   to_come   — the rest of the probation
-- Shown on the driver's home + loading-list screens and on the tablet's driver profile.
-- The driver reads their own; list writers and admins read anyone's.
create or replace function public.loadq_probation_days(p_driver uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_id uuid := coalesce(p_driver, auth.uid()); v_prob jsonb; v_start date; v_end date; v_today date;
        v_total int; v_dep int; v_lot int; v_abs int; v_trips int; v_kinds jsonb;
begin
  if v_id is null then return null; end if;
  if v_id <> auth.uid() and not public.loadq_can_write_list(null) then return null; end if;
  v_prob := public.loadq_raffle_probation(v_id);
  if v_prob is null then return null; end if;

  v_today := (now() at time zone 'America/Toronto')::date;
  v_start := ((v_prob->>'signed_up_at')::timestamptz at time zone 'America/Toronto')::date;
  v_end   := ((v_prob->>'ends_at')::timestamptz at time zone 'America/Toronto')::date;   -- first free day
  v_total := greatest(1, (v_prob->>'days_total')::int);

  with days as (
    select g::date d from generate_series(v_start, least(v_today, v_end - 1), interval '1 day') g
  ), dep as (
    select (h.ended_at at time zone 'America/Toronto')::date d, count(*) n
      from loading_history h
     where h.driver_id = v_id and h.end_reason = 'departed'
       and h.ended_at >= (v_start::timestamp at time zone 'America/Toronto')
     group by 1
  ), lot as (
    select (v.arrived_at at time zone 'America/Toronto')::date d from loadq_lot_visits v
     where v.driver_id = v_id and v.arrived_at >= (v_start::timestamp at time zone 'America/Toronto')
    union
    select (h.load_start_at at time zone 'America/Toronto')::date from loading_history h
     where h.driver_id = v_id and h.load_start_at >= (v_start::timestamp at time zone 'America/Toronto')
    union
    select (h.ended_at at time zone 'America/Toronto')::date from loading_history h
     where h.driver_id = v_id and h.ended_at >= (v_start::timestamp at time zone 'America/Toronto')
  ), k as (
    select d.d,
           case when exists (select 1 from dep where dep.d = d.d) then 'departed'
                when exists (select 1 from lot where lot.d = d.d) then 'at_lot'
                when d.d = v_today then 'today_none'
                else 'absent' end as kind
      from days d
  )
  select count(*) filter (where kind = 'departed'), count(*) filter (where kind = 'at_lot'),
         count(*) filter (where kind = 'absent'),
         coalesce((select sum(n) from dep where dep.d < v_end), 0),
         coalesce(jsonb_agg(kind order by d), '[]'::jsonb)
    into v_dep, v_lot, v_abs, v_trips, v_kinds from k;

  return v_prob || jsonb_build_object(
    'days_departed', v_dep, 'days_at_lot', v_lot, 'days_absent', v_abs,
    'days_to_come', greatest(0, v_total - v_dep - v_lot - v_abs),
    'trips', v_trips,
    -- one entry per day from signup to today, oldest first (2026-12-06: clock pie, one slice per day)
    'day_kinds', v_kinds);
end $$;
revoke all on function public.loadq_probation_days(uuid) from public, anon;
grant execute on function public.loadq_probation_days(uuid) to authenticated;
