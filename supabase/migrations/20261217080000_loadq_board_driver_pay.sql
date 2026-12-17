-- Board shows what the driver earns (Thomas, 2026-12-17: « show 75,34 not 96 »), like « Mes courses » already does.
CREATE OR REPLACE FUNCTION public.loadq_scheduled_open()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', r.id, 'scheduled_date', r.scheduled_date, 'seats', r.seats, 'time_block', r.time_block,
    'pickup_time', r.pickup_time, 'ride_type', r.ride_type,
    'origin', r.origin_address, 'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
    'dropoff', r.dest_address, 'dest_region', r.dest_region, 'fare_cents', coalesce(r.driver_payout_cents, r.fare_cents)
  ) order by r.scheduled_date), '[]'::jsonb)
  from public.loadq_ride_requests r
  where r.kind='scheduled' and r.driver_id is null and r.payment_status='paid'
    and r.status not in ('cancelled','expired','completed') and r.scheduled_date >= current_date;
$function$

;
-- and Cynthia's trip released again (it had been taken back at 13:34)
update public.loadq_ride_requests set driver_id = null, status = 'paid', updated_at = now() where id = '6226dfe2-1166-4bfc-a8f2-cd88553a68a7' and status = 'assigned';
