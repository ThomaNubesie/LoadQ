-- Uber-style home (2026-12-20): the rider's recent door-to-door places (pickups and drop-offs), newest first,
-- plus the last pickup (pre-fills "From"). We don't guess which one is "home".
create or replace function public.loadq_my_places()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with p as (
    select r.origin_address address, null::text region, r.created_at at from public.loadq_ride_requests r
     where r.passenger_id = auth.uid() and r.kind = 'scheduled' and r.origin_address is not null
    union all
    select r.dest_address, r.dest_region, r.created_at from public.loadq_ride_requests r
     where r.passenger_id = auth.uid() and r.kind = 'scheduled' and r.dest_address is not null)
  select jsonb_build_object(
    'last_pickup', (select r.origin_address from public.loadq_ride_requests r
                     where r.passenger_id = auth.uid() and r.kind = 'scheduled' and r.origin_address is not null
                     order by r.created_at desc limit 1),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('address', x.address, 'region', x.region) order by x.last desc)
       from (select address, max(region) region, max(at) last from p group by address order by max(at) desc limit 4) x), '[]'::jsonb))
  where auth.uid() is not null
$$;
revoke all on function public.loadq_my_places() from public, anon;
grant execute on function public.loadq_my_places() to authenticated;
