-- What the driver takes, kept apart from what the passenger paid.
--
-- A ride had one money column, fare_cents, and the driver surfaces showed it
-- directly. So making Dolly see her $75.34 on Cynthia's 18 Dec ride (2026-12-14)
-- meant overwriting the passenger's price — the same field her receipt and her
-- history read from, and she had already paid $96.51 by Interac.
--
-- Kolis already separates these (kolis_parcels.driver_payout_cents, which the
-- courier sees while price_cents stays the customer's). Rides now do the same.
alter table public.loadq_ride_requests
  add column if not exists driver_payout_cents integer;
comment on column public.loadq_ride_requests.driver_payout_cents is
  'What the driver collects/receives. fare_cents stays what the passenger paid; the difference is the company''s.';

-- The driver's screens show the driver's money. fare_cents is kept in the payload
-- under its own name so nothing that reads it breaks, but the headline figure a
-- driver sees is now their take when one is set.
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
      -- the driver's headline figure: their take when one is set
      'fare_cents', coalesce(r.driver_payout_cents, r.fare_cents),
      'driver_payout_cents', r.driver_payout_cents,
      'passenger_fare_cents', r.fare_cents,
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

-- An offer shows the same money the driver would actually get.
create or replace function public.loadq_ride_driver_offers()
returns table(offer_id uuid, request_id uuid, kind text, pickup_label text, dest_region text,
              dest_address text, fare_cents integer, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.request_id, r.kind, r.pickup_label, r.dest_region, r.dest_address,
         coalesce(r.driver_payout_cents, r.fare_cents) as fare_cents, o.expires_at
  from public.loadq_ride_offers o
  join public.loadq_ride_requests r on r.id = o.request_id
  where o.driver_id = auth.uid() and o.responded_at is null and o.expires_at > now()
    and r.status in ('quoted','offered','paid');
$$;

-- Cynthia's 18 Dec ride: she paid $96.51, Dolly collects $75.34 by Interac,
-- the company keeps $21.17.
update public.loadq_ride_requests
   set fare_cents = 9651, driver_payout_cents = 7534
 where id = '6226dfe2-1166-4bfc-a8f2-cd88553a68a7';
