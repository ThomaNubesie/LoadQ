-- Loading-time analysis on the tablet (Thomas, 2026-12-07: "analysis on loading time per day, 1/2 day
-- and hour ... colored" → option C of the mockup). One row per departure at a lot: Toronto date, start
-- hour, minutes from the start of loading to departure. Sessions under 2 minutes (crossed off with no
-- loading period) are returned with their count so the page can say how many were left out.
-- Admins only.
create or replace function public.loadq_loading_times(p_zone text, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  if not public.loadq_is_admin() then return jsonb_build_object('ok', false, 'error', 'admin_only'); end if;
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
revoke all on function public.loadq_loading_times(text, int) from public, anon;
grant execute on function public.loadq_loading_times(text, int) to authenticated;
