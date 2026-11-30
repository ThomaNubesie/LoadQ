-- 100 km rule, sweep (2026-11-29): phones go quiet (app closed, pocket), so the check that runs on
-- each new position missed drivers whose last position was taken just before. Every 5 minutes,
-- re-check every driver on a line using their LAST position if it is under 30 minutes old.
-- Older positions are never used.
create or replace function public.loadq_far_sweep()
returns int language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0;
begin
  if lower(coalesce(public.loadq_setting('far_removal_enabled'), 'false')) <> 'true' then return 0; end if;
  for r in
    select distinct d.id, d.current_lat, d.current_lng
      from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
     where qe.status in ('waiting', 'loading', 'standby', 'paused')
       and d.current_lat is not null and d.location_at > now() - interval '30 minutes'
  loop
    perform public.loadq__far_check(r.id, r.current_lat, r.current_lng);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.loadq_far_sweep() from public, anon, authenticated;
select cron.schedule('loadq-far-sweep', '*/5 * * * *', $$select public.loadq_far_sweep()$$);
