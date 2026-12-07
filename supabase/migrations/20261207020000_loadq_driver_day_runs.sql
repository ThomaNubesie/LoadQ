-- Driver app, My Loading (Thomas, 2026-12-07):
--   "put it [loading-time analysis] in the driver app too in my loading" → drivers may read a lot's
--     loading times (dates, hours, minutes only — no names).
--   "driver should be able to select a day to see his loading, passengers who paid etc." →
--     loadq_my_run_days: the days with departures (for the day picker);
--     loadq_my_runs_on: that day's departures with clients and payment.

create or replace function public.loadq_loading_times(p_zone text, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  if not exists (select 1 from drivers where id = auth.uid()) then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  return jsonb_build_object('ok', true,
    'zone', (select name from zones where id = p_zone),
    'excluded', (select count(*) from loading_history h
                  where h.zone_id = p_zone and h.end_reason = 'departed' and h.load_start_at is not null
                    and h.ended_at >= v_from and h.ended_at - h.load_start_at < interval '2 minutes'),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_array(
               to_char(h.load_start_at at time zone 'America/Toronto', 'YYYY-MM-DD'),
               extract(hour from h.load_start_at at time zone 'America/Toronto')::int,
               round(extract(epoch from h.ended_at - h.load_start_at) / 60)::int)
             order by h.load_start_at)
        from loading_history h
       where h.zone_id = p_zone and h.end_reason = 'departed' and h.load_start_at is not null
         and h.ended_at >= v_from and h.ended_at - h.load_start_at >= interval '2 minutes'), '[]'::jsonb));
end $$;

-- Days on which I left with clients, newest first (last p_days days).
create or replace function public.loadq_my_run_days(p_days int default 30)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(x order by x.day desc), '[]'::json) from (
    select (p.departed_at at time zone 'America/Toronto')::date as day, count(*) as runs,
           sum((select count(*) from loadq_seats s where s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status <> 'released')) as clients,
           sum((select count(*) from loadq_seats s where s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status = 'awaiting')) as owing
      from loadq_payouts p
     where p.driver_id = auth.uid()
       and p.departed_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
     group by 1) x
$$;
revoke all on function public.loadq_my_run_days(int) from public, anon;
grant execute on function public.loadq_my_run_days(int) to authenticated;

-- My departures on one day (Toronto calendar day), each with its clients and how each paid.
create or replace function public.loadq_my_runs_on(p_day date)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(r order by r.departed_at), '[]'::json) from (
    select coalesce(p.entry_ref, p.entry_id) as entry_ref, p.zone_id, p.destination, p.departed_at,
           p.gross_cents, p.fee_cents, p.net_cents, p.driver_collected_cents,
           public.loadq__run_seats(coalesce(p.entry_ref, p.entry_id)) as seats
      from loadq_payouts p
     where p.driver_id = auth.uid()
       and (p.departed_at at time zone 'America/Toronto')::date = p_day) r
$$;
revoke all on function public.loadq_my_runs_on(date) from public, anon;
grant execute on function public.loadq_my_runs_on(date) to authenticated;
