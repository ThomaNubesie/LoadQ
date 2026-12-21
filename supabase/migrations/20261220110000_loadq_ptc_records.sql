-- PTC licence — "REQUIREMENTS - DATA SHARING" (City of Ottawa guide): records the Chief Licence Inspector may request,
-- to be provided within 48 hours. One row per trip requested over a period (Toronto dates, inclusive):
--   type (lot seat / door-to-door / pickup run / parcel), requested at, fulfilled or not (+ reason), start and end as a
--   3-character postal code (FSA) or the place, driver full name, plate, start / end / duration, minutes en route to the
--   pickup when known, passengers, fare and accessibility surcharge.
-- Lot seat durations/distances are the route's planned values (loadq_route_fares), marked estimated.
-- Thomas 2026-12-20. Lead / admins only.
create or replace function public.loadq__fsa(p_text text) returns text
language sql immutable as $$
  select upper((regexp_match(coalesce(p_text, ''), '([A-Za-z][0-9][A-Za-z])\s?[0-9][A-Za-z][0-9]'))[1])
$$;

create or replace function public.loadq_ptc_records(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_from timestamptz; v_to timestamptz; v_rows jsonb;
begin
  if not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then
    return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_from is null or p_to is null or p_to < p_from then return jsonb_build_object('ok', false, 'error', 'bad_dates'); end if;
  v_from := p_from::timestamp at time zone 'America/Toronto';
  v_to   := (p_to + 1)::timestamp at time zone 'America/Toronto';

  with
  -- 1. lot seats sold (passengers and parcels). Departure = the seat-trip stamp, else the « Parti » / départ logged for
  --    that driver after the sale (many cars leave without « Partir » being tapped), else the payment time.
  lot_done as (
    select case when s.kind = 'parcel' then 'parcel' else 'lot_seat' end as type,
           s.reference as ref, s.created_at as requested_at, true as fulfilled, null::text as reason,
           coalesce(public.loadq__fsa(z.address), z.name) as start_point,
           coalesce(public.loadq__fsa(s.parcel_dropoff_address), initcap(s.destination)) as end_point,
           d.full_name as driver, v.plate, dep.at as start_at,
           dep.at + make_interval(mins => coalesce(f.duration_minutes, 0)) as end_at,
           f.duration_minutes as duration_min, f.distance_km, true as estimated, 0 as en_route_min,
           1 as passengers, s.fare_cents, coalesce(s.surcharge_cents, 0) as surcharge_cents
      from loadq_seats s
      left join loadq_seat_trips st on st.seat_id = s.id
      left join zones z on z.id = s.zone_id
      left join drivers d on d.id = s.driver_id
      left join queue_entries q on q.id = s.entry_id
      left join vehicles v on v.id = coalesce(s.vehicle_id, q.vehicle_id)
      left join loadq_route_fares f on f.zone_id = s.zone_id and f.destination_region = s.destination
      left join lateral (select coalesce(st.departed_at,
                  (select min(l.at) from loadq_list_log l where l.action in ('parti', 'depart') and l.undone_at is null
                      and l.driver_id = s.driver_id and l.at >= s.created_at and l.at < s.created_at + interval '1 day'),
                  s.paid_at) as at) dep on true
     where s.status in ('paid', 'awaiting') and s.created_at >= v_from and s.created_at < v_to
       and (s.status = 'paid' or q.status = 'ended' or q.id is null)),
  -- 2. lot seats requested but released (not fulfilled)
  lot_not as (
    select case when s.kind = 'parcel' then 'parcel' else 'lot_seat' end, s.reference, s.created_at, false,
           coalesce(s.released_reason, 'released'),
           coalesce(public.loadq__fsa(z.address), z.name), initcap(s.destination),
           d.full_name, v.plate, null::timestamptz, null::timestamptz, null::int, null::int, false, null::int,
           1, s.fare_cents, coalesce(s.surcharge_cents, 0)
      from loadq_seats s
      left join zones z on z.id = s.zone_id
      left join drivers d on d.id = s.driver_id
      left join queue_entries q on q.id = s.entry_id
      left join vehicles v on v.id = coalesce(s.vehicle_id, q.vehicle_id)
     where s.status = 'released' and s.created_at >= v_from and s.created_at < v_to),
  -- 3. door-to-door and on-demand rides
  rides as (
    select case r.kind when 'scheduled' then 'door_to_door' when 'on_demand' then 'on_demand' else coalesce(r.kind, 'ride') end,
           r.pay_ref, r.created_at, r.status = 'completed',
           case when r.status = 'completed' then null else coalesce(nullif(r.cancel_reason, ''), r.status) end,
           coalesce(public.loadq__fsa(r.origin_address), r.origin_address), coalesce(public.loadq__fsa(r.dest_address), r.dest_address, initcap(r.dest_region)),
           d.full_name, v.plate, r.picked_up_at, r.completed_at,
           case when r.picked_up_at is not null and r.completed_at is not null then (extract(epoch from (r.completed_at - r.picked_up_at)) / 60)::int end,
           null::int, false,
           case when r.started_at is not null and r.picked_up_at is not null then (extract(epoch from (r.picked_up_at - r.started_at)) / 60)::int end,
           coalesce(r.seats, 1), r.fare_cents, 0
      from loadq_ride_requests r
      left join drivers d on d.id = r.driver_id
      left join lateral (select vv.plate from vehicles vv where vv.driver_id = r.driver_id and vv.is_active order by vv.created_at limit 1) v on true
     where r.created_at >= v_from and r.created_at < v_to
       and r.status in ('completed', 'cancelled', 'expired')),
  -- 4. pickup runs (home → loading lot)
  pickups as (
    select 'pickup_run', p.pay_ref, p.created_at, p.status = 'dropped',
           case when p.status = 'dropped' then null else p.status end,
           coalesce(public.loadq__fsa(p.pickup_address), p.pickup_address), coalesce(z.name, p.drop_zone_id),
           d.full_name, v.plate, p.picked_up_at, run.departed_at,
           case when p.picked_up_at is not null and run.departed_at is not null then (extract(epoch from (run.departed_at - p.picked_up_at)) / 60)::int end,
           null::int, false, null::int, coalesce(p.seats, 1), p.total_cents, 0
      from loadq_pickup_requests p
      left join loadq_pickup_runs run on run.id = p.run_id
      left join drivers d on d.id = run.driver_id
      left join vehicles v on v.id = run.vehicle_id
      left join zones z on z.id = coalesce(p.drop_zone_id, run.loading_zone_id)
     where p.created_at >= v_from and p.created_at < v_to and p.status in ('dropped', 'cancelled')),
  allr as (select * from lot_done union all select * from lot_not union all select * from rides union all select * from pickups)
  select coalesce(jsonb_agg(jsonb_build_object(
           'type', a.type, 'reference', a.ref, 'requested_at', a.requested_at, 'fulfilled', a.fulfilled, 'not_fulfilled_reason', a.reason,
           'start_point', a.start_point, 'end_point', a.end_point, 'driver_full_name', a.driver, 'plate', a.plate,
           'trip_start', a.start_at, 'trip_end', a.end_at, 'duration_min', a.duration_min, 'distance_km', a.distance_km,
           'duration_estimated', a.estimated, 'en_route_to_pickup_min', a.en_route_min, 'passengers', a.passengers,
           'fare_cents', a.fare_cents, 'accessibility_surcharge_cents', a.surcharge_cents) order by a.requested_at), '[]'::jsonb)
    into v_rows
    from allr a(type, ref, requested_at, fulfilled, reason, start_point, end_point, driver, plate, start_at, end_at,
                duration_min, distance_km, estimated, en_route_min, passengers, fare_cents, surcharge_cents);

  return jsonb_build_object('ok', true, 'from', p_from, 'to', p_to, 'rows', v_rows,
    'summary', (select jsonb_build_object(
        'requested', count(*),
        'fulfilled', count(*) filter (where (x->>'fulfilled')::boolean),
        'not_fulfilled', count(*) filter (where not (x->>'fulfilled')::boolean),
        'passenger_trips_fulfilled', count(*) filter (where (x->>'fulfilled')::boolean and x->>'type' <> 'parcel'),
        'surcharge_cents', coalesce(sum((x->>'accessibility_surcharge_cents')::int) filter (where (x->>'fulfilled')::boolean), 0))
      from jsonb_array_elements(v_rows) x));
end $$;
revoke all on function public.loadq_ptc_records(date, date) from public, anon;
grant execute on function public.loadq_ptc_records(date, date) to authenticated;
