-- A driver sees their own number, and only their own.
--
-- 20261214100000 split driver_payout_cents from fare_cents but did two things
-- wrong: loadq_scheduled_mine — the RPC the driver's « Réservations » screen
-- actually calls — still returned the passenger's fare, and loadq_ride_active
-- started shipping passenger_fare_cents to the driver, which hands them the
-- split. How the payment is divided stays internal (Thomas, 2026-12-14).
create or replace function public.loadq_scheduled_mine()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', r.id, 'scheduled_date', r.scheduled_date, 'status', r.status, 'seats', r.seats, 'time_block', r.time_block,
    'pickup_time', r.pickup_time, 'ride_type', r.ride_type, 'driver_eta', r.driver_eta,
    'origin', r.origin_address, 'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
    'dropoff', r.dest_address, 'dropoff_lat', r.dest_lat, 'dropoff_lng', r.dest_lng,
    'dest_region', r.dest_region,
    -- the driver's own money, never the passenger's price
    'fare_cents', coalesce(r.driver_payout_cents, r.fare_cents),
    'rider', (select full_name from public.passengers p where p.id=r.passenger_id),
    'rider_phone', (select phone from public.passengers p where p.id=r.passenger_id)
  ) order by r.scheduled_date), '[]'::jsonb)
  from public.loadq_ride_requests r
  where r.kind='scheduled' and r.driver_id=auth.uid()
    and r.status not in ('cancelled','expired','completed') and r.scheduled_date >= current_date - 1;
$$;

-- Same for the on-demand screen: drop passenger_fare_cents from the payload.
create or replace function public.loadq_ride_active()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(x) from (
    select json_build_object(
      'id', r.id, 'kind', r.kind, 'status', r.status, 'seats', r.seats,
      'ride_type', r.ride_type, 'scheduled_date', r.scheduled_date, 'time_block', r.time_block,
      'origin_address', r.origin_address, 'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
      'dest_address', r.dest_address, 'dest_region', r.dest_region,
      'dest_lat', r.dest_lat, 'dest_lng', r.dest_lng,
      'pickup_type', r.pickup_type, 'pickup_label', r.pickup_label,
      'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng,
      'payment_method', r.payment_method, 'payment_status', r.payment_status,
      'fare_cents', coalesce(r.driver_payout_cents, r.fare_cents),
      'notes', r.notes, 'passenger_id', r.passenger_id,
      'passenger_name', (select full_name from public.passengers p where p.id = r.passenger_id),
      'passenger_phone', (select phone from public.passengers p where p.id = r.passenger_id),
      'arrived_at', r.arrived_at, 'picked_up_at', r.picked_up_at,
      'started_at', r.started_at, 'completed_at', r.completed_at,
      'created_at', r.created_at)::jsonb as x
    from public.loadq_ride_requests r
    where r.driver_id = auth.uid()
      and r.status in ('assigned','arrived','picked_up','started')
    order by r.scheduled_date nulls first, r.created_at) y), '[]'::jsonb);
$$;
