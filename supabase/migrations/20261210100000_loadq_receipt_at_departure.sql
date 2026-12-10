-- Receipt at departure for every client (Thomas, 2026-12-10: drivers do not tap « Reçu », so unpaid-on-paper clients never
-- got a receipt). Unpaid seats now get one too, saying « à payer au chauffeur »; only departures from now on.
insert into public.loadq_settings (key, value) select 'departure_receipt_from', now()::text
 where not exists (select 1 from public.loadq_settings where key = 'departure_receipt_from');

CREATE OR REPLACE FUNCTION public.loadq_seat_receipts_due(p_limit integer DEFAULT 50)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((
    select json_agg(x order by x->>'departed_at')
      from (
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
                 'vehicle', p.vehicle_desc, 'plate', p.plate) as x
          from loadq_seats s
          join loadq_payouts p on p.entry_ref = s.entry_ref
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where (s.status = 'paid'
                -- 2026-12-10 (Thomas: receipt at departure): unpaid seats get one too — « à payer au chauffeur » —
                -- for departures from the switch-on time (older trips are not texted days late)
                or (s.status = 'awaiting' and p.departed_at >= coalesce(nullif(public.loadq_setting('departure_receipt_from'), '')::timestamptz, 'infinity')))
           and s.receipt_sent_at is null and s.receipt_attempts < 5
           and p.departed_at is not null and p.departed_at > now() - interval '7 days'
         limit p_limit) y), '[]'::json)
$function$;
