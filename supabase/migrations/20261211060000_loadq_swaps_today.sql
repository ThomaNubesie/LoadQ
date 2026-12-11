-- Swap marker, option A (Thomas, 2026-12-11): when two drivers exchange places, both rows keep a « ⇄ <partner> · HH:MM »
-- badge on the tablet and in the app until midnight. Today's (Toronto) not-undone swaps on one line, one row per driver
-- (both sides), the latest swap per driver. Names only — already visible on the line.
create or replace function public.loadq_swaps_today(p_zone text, p_dest text)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object('driver_id', x.me, 'other_id', x.other, 'other_name', x.other_name, 'at', x.at)), '[]'::json)
  from (
    select distinct on (me) me, other, other_name, at from (
      select driver_id me, other_driver_id other, other_driver_name other_name, at from loadq_list_log l
       where l.action = 'swap' and l.undone_at is null and l.zone_id = p_zone and l.destination = p_dest
         and l.at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')
      union all
      select other_driver_id, driver_id, driver_name, at from loadq_list_log l
       where l.action = 'swap' and l.undone_at is null and l.zone_id = p_zone and l.destination = p_dest
         and l.at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')
    ) s where me is not null and other is not null
    order by me, at desc) x
$$;
revoke all on function public.loadq_swaps_today(text, text) from public, anon;
grant execute on function public.loadq_swaps_today(text, text) to authenticated;
