-- 2026-12-24 (Thomas: "in the text a break down should be shown"): the seat card carries tax_cents and surcharge_cents.
CREATE OR REPLACE FUNCTION public.loadq_seat_card(p_seat uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'seat_id', s.id, 'seat_no', s.seat_no, 'status', s.status,
    'reference', coalesce(s.group_ref, s.reference),
    'fare_cents', case when s.group_ref is null then s.fare_cents
                  else (select sum(x.fare_cents) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'seat_nos', case when s.group_ref is null then jsonb_build_array(s.seat_no)
                else (select jsonb_agg(x.seat_no order by x.seat_no) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'passenger', s.passenger_name, 'phone', s.passenger_phone,
    'driver', d.full_name, 'driver_phone', d.phone, 'make', v.make, 'model', v.model, 'color', v.color, 'plate', v.plate,
    'origin', initcap(split_part(qe.zone_id, '-', 1)),
    'destination', coalesce(ds.name, initcap(qe.destination_region)),
    'kind', s.kind, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone, 'pay_intent', s.pay_intent, 'parcel_payer', s.parcel_payer, 'dropoff', coalesce(s.dropoff_note, s.parcel_dropoff_address, (select z.name from public.zones z where z.id = s.parcel_dropoff_zone)),
    -- 2026-12-24: breakdown for the payment text (HST 13 % and accessibility surcharge), summed for a group like the fare
    'tax_cents', case when s.group_ref is null then s.tax_cents
                 else (select sum(x.tax_cents) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'surcharge_cents', case when s.group_ref is null then s.surcharge_cents
                 else (select sum(x.surcharge_cents) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'pay_to_driver', s.paid_to_driver,
    'pay_to', case when s.paid_to_driver then public.loadq_driver_interac_to(qe.driver_id) end)
  from public.loadq_seats s
  join public.queue_entries qe on qe.id = s.entry_id
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.destinations ds on ds.code = qe.destination_region
  where s.id = p_seat;
$function$;
