-- Driver profile on the tablet: how often and on which weekdays he works (Thomas, 2026-12-08: "it should appear on
-- driver profile as well"). Any list writer or admin (they open profiles). Same counting as « Équipe »: a day counts
-- when he left, the sheet recorded something about him, or his car started loading — not GPS alone.
create or replace function public.loadq_driver_work_pattern(p_driver uuid, p_days int default 90)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 730)); ds date[];
begin
  if not public.loadq_can_write_list(null) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select coalesce(array_agg(distinct dd order by dd desc), '{}') into ds from (
    select (h.ended_at at time zone 'America/Toronto')::date dd from loading_history h
     where h.driver_id = p_driver and h.ended_at >= v_from and (h.end_reason = 'departed' or h.load_start_at is not null)
    union
    select (l.at at time zone 'America/Toronto')::date from loadq_list_log l where l.driver_id = p_driver and l.at >= v_from) u;
  return json_build_object('ok', true, 'days_back', p_days,
    'days', cardinality(ds),
    'departure_days', (select count(distinct (h.ended_at at time zone 'America/Toronto')::date) from loading_history h
                        where h.driver_id = p_driver and h.end_reason = 'departed' and h.ended_at >= v_from),
    'departures', (select count(*) from loading_history h where h.driver_id = p_driver and h.end_reason = 'departed' and h.ended_at >= v_from),
    'dow', array(select (select count(*) from unnest(ds) x where extract(isodow from x) = k) from generate_series(1, 7) k),
    'recent', (select json_agg(x) from (select unnest(ds[1:14]) x) r));
end $$;
revoke all on function public.loadq_driver_work_pattern(uuid, int) from public, anon;
grant execute on function public.loadq_driver_work_pattern(uuid, int) to authenticated;
