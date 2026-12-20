-- Uber-style home (2026-12-20): the rider's saved "Home" (last door-to-door pickup address) and recent drop-offs.
create or replace function public.loadq_my_places()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'home', (select r.origin_address from public.loadq_ride_requests r
              where r.passenger_id = auth.uid() and r.kind = 'scheduled' and r.origin_address is not null
              order by r.created_at desc limit 1),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('address', x.dest_address, 'region', x.dest_region) order by x.last desc)
       from (select r.dest_address, max(r.dest_region) dest_region, max(r.created_at) last
               from public.loadq_ride_requests r
              where r.passenger_id = auth.uid() and r.kind = 'scheduled' and r.dest_address is not null
              group by r.dest_address order by max(r.created_at) desc limit 3) x), '[]'::jsonb))
  where auth.uid() is not null
$$;
revoke all on function public.loadq_my_places() from public, anon;
grant execute on function public.loadq_my_places() to authenticated;
