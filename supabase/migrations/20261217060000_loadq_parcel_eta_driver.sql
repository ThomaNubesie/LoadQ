-- Estimated delivery for drivers (Thomas, 2026-12-17): parcel_eta in the seat lists the driver app reads, and a list of departed
-- parcels still without one, so loadq-passenger-receipt computes it at departure (not only when the receipt goes out).
CREATE OR REPLACE FUNCTION public.loadq_seats_for_entry(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage(p_entry)
    then json_build_object('ok', false, 'error', 'forbidden')
    else json_build_object(
      'ok', true,
      'entry_id', p_entry,
      'capacity', coalesce((select greatest(public.loadq_cap_seats(v.seats, q.seat_cap) - 1, 0) from queue_entries q
                              join vehicles v on v.id = q.vehicle_id where q.id = p_entry), 0),
      'fare_cents', coalesce((select f.fare_cents from queue_entries q
                                join loadq_route_fares f
                                  on f.zone_id = q.zone_id and f.destination_region = q.destination_region
                               where q.id = p_entry), 0),
      'fee_cents', public.loadq_seat_fee_cents(),
      'seats', coalesce((
        select json_agg(json_build_object(
                 'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name,
                 'phone', s.passenger_phone, 'email', s.passenger_email, 'channel', s.channel, 'method', s.method,
                 'status', s.status, 'fare_cents', s.fare_cents, 'fee_cents', s.fee_cents,
                 'reference', coalesce(s.group_ref, s.reference), 'paid_at', s.paid_at,
                 'kind', s.kind, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
                 'pay_intent', s.pay_intent, 'to_driver', s.paid_to_driver,
                 'parcel_dropoff', (select z.name from zones z where z.id = s.parcel_dropoff_zone),
                 'parcel_eta', s.parcel_eta, 'parcel_dropoff_lot_address', (select z.address from zones z where z.id = s.parcel_dropoff_zone),
                 'parcel_address', s.parcel_dropoff_address, 'parcel_payer', s.parcel_payer) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json))
  end
$function$

;
CREATE OR REPLACE FUNCTION public.loadq__run_seats(p_entry_ref uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object(
           'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name, 'phone', s.passenger_phone,
           'kind', s.kind, 'recipient_name', s.recipient_name, 'status', s.status, 'method', s.method,
           'pay_intent', s.pay_intent, 'to_driver', s.paid_to_driver, 'fare_cents', s.fare_cents,
           'reference', coalesce(s.group_ref, s.reference), 'paid_at', s.paid_at, 'adjusted', s.adjusted, 'recipient_phone', s.recipient_phone,
           'parcel_dropoff', (select z.name from zones z where z.id = s.parcel_dropoff_zone),
           'parcel_eta', s.parcel_eta, 'parcel_dropoff_lot_address', (select z.address from zones z where z.id = s.parcel_dropoff_zone),
           'parcel_address', s.parcel_dropoff_address, 'parcel_payer', s.parcel_payer) order by s.seat_no), '[]'::json)
    from loadq_seats s where s.entry_ref = p_entry_ref and s.status <> 'released'
$function$

;
create or replace function public.loadq_parcels_eta_due()
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object('seat_id', s.id, 'departed_at', p.departed_at)), '[]'::json)
    from public.loadq_seats s join public.loadq_payouts p on p.entry_ref = s.entry_ref
   where s.kind = 'parcel' and s.status <> 'released' and s.parcel_eta is null
     and p.departed_at is not null and p.departed_at > now() - interval '24 hours'
$$;
revoke all on function public.loadq_parcels_eta_due() from public, anon, authenticated;
