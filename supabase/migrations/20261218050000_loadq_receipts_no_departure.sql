-- Receipts for paid seats whose car left without « Partir » (Thomas, 2026-12-18, incl. the 15 past ones).
CREATE OR REPLACE FUNCTION public.loadq_seat_receipts_due(p_limit integer DEFAULT 50)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((
    select json_agg(x order by x->>'departed_at')
      from (select x from (
        select json_build_object(
                 'seat_id', s.id, 'reference', coalesce(s.group_ref, s.reference),
                 'group_key', coalesce(s.group_ref,
                    coalesce(s.entry_ref::text, '') || ':' || coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''),'\D','','g'),10),''), s.id::text)),
                 'name', s.passenger_name, 'phone', s.passenger_phone,
                 'email', coalesce(s.passenger_email, c.raw #>> '{customer_details,email}'),
                 'seat_no', s.seat_no, 'method', s.method, 'status', s.status, 'pay_intent', s.pay_intent,
                 'rate_cents', s.fare_cents,
                 'surcharge_cents', public.loadq_setting_int('city_trip_fee_cents', 12)
                                  + public.loadq_setting_int('city_accessibility_surcharge_cents', 12),
                 'fare_cents', s.fare_cents,
                 'departed_at', p.departed_at, 'paid_at', s.paid_at,
                 'zone', p.zone_id, 'destination', p.destination,
                 'duration_minutes', p.duration_minutes, 'distance_km', p.distance_km,
                 'driver', p.driver_name,
                 'driver_first', split_part(btrim(coalesce(p.driver_name,'')), ' ', 1),
                 'vehicle', p.vehicle_desc, 'plate', p.plate,
                 -- new 2026-12-13: a parcel receipts both parties
                 'kind_seat', coalesce(s.kind,'passenger'),
                 'recipient_name', s.recipient_name,
                 'recipient_phone', s.recipient_phone,
                 'dropoff_note', coalesce(s.dropoff_note, s.parcel_dropoff_address, (select z.name from public.zones z where z.id = s.parcel_dropoff_zone))) as x
          from loadq_seats s
          join loadq_payouts p on p.entry_ref = s.entry_ref
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where (s.status = 'paid'
                or (s.status = 'awaiting' and p.departed_at >= coalesce(nullif(public.loadq_setting('departure_receipt_from'), '')::timestamptz, 'infinity')))
           and s.receipt_sent_at is null and s.receipt_attempts < 5
           and p.departed_at is not null and p.departed_at > now() - interval '7 days'
         union all
        -- 2026-12-18 (Thomas): a paid seat whose car left the line without « Partir » (Parti, removed, end of day) gets its
        -- receipt too — driver, car and trip taken from the seat. From 1 Dec (the 15 that never got one are sent once).
        select json_build_object(
                 'seat_id', s.id, 'reference', coalesce(s.group_ref, s.reference),
                 'group_key', coalesce(s.group_ref,
                    coalesce(s.entry_ref::text, '') || ':' || coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''),'\D','','g'),10),''), s.id::text)),
                 'name', s.passenger_name, 'phone', s.passenger_phone,
                 'email', coalesce(s.passenger_email, c.raw #>> '{customer_details,email}'),
                 'seat_no', s.seat_no, 'method', s.method, 'status', s.status, 'pay_intent', s.pay_intent,
                 'rate_cents', s.fare_cents,
                 'surcharge_cents', public.loadq_setting_int('city_trip_fee_cents', 12)
                                  + public.loadq_setting_int('city_accessibility_surcharge_cents', 12),
                 'fare_cents', s.fare_cents,
                 'departed_at', coalesce(t.departed_at, s.paid_at, s.created_at), 'paid_at', s.paid_at,
                 'zone', s.zone_id, 'destination', s.destination,
                 'duration_minutes', null, 'distance_km', null,
                 'driver', d.full_name,
                 'driver_first', split_part(btrim(coalesce(d.full_name,'')), ' ', 1),
                 'vehicle', nullif(concat_ws(' ', v.make, v.model, v.color), ''), 'plate', v.plate,
                 'kind_seat', coalesce(s.kind,'passenger'),
                 'recipient_name', s.recipient_name,
                 'recipient_phone', s.recipient_phone,
                 'dropoff_note', coalesce(s.dropoff_note, s.parcel_dropoff_address, (select z.name from public.zones z where z.id = s.parcel_dropoff_zone)))
          from loadq_seats s
          left join loadq_seat_trips t on t.seat_id = s.id
          left join drivers d on d.id = s.driver_id
          left join vehicles v on v.id = s.vehicle_id
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where s.status = 'paid' and s.receipt_sent_at is null and s.receipt_attempts < 5
           and s.created_at >= '2026-12-01' and s.created_at > now() - interval '30 days'
           and not exists (select 1 from loadq_payouts p where p.entry_ref = s.entry_ref)
           and not exists (select 1 from queue_entries q where q.id = s.entry_ref and q.status <> 'ended')
         ) u limit p_limit) y), '[]'::json)
$function$;
