-- One receipt per customer, not per seat (2026-11-29: Thomas got two receipts for his two seats).
-- receipts_due now carries a group key: the seats' shared group reference, else the same car +
-- the same phone. loadq-passenger-receipt sends one message per key with every seat and the
-- total, plus the app link — so the separate "download the app" text is retired.
create or replace function public.loadq_seat_receipts_due(p_limit integer default 50)
returns json language sql stable security definer set search_path to 'public' as $function$
  select coalesce((
    select json_agg(x order by x->>'departed_at')
      from (
        select json_build_object(
                 'seat_id', s.id, 'reference', coalesce(s.group_ref, s.reference),
                 'group_key', coalesce(s.group_ref,
                    s.entry_id::text || ':' || coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''),'\D','','g'),10),''), s.id::text)),
                 'name', s.passenger_name, 'phone', s.passenger_phone,
                 'email', coalesce(s.passenger_email, c.raw #>> '{customer_details,email}'),
                 'seat_no', s.seat_no, 'method', s.method,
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
          join loadq_payouts p on p.entry_id = s.entry_id
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where s.status = 'paid' and s.receipt_sent_at is null
           and p.departed_at is not null and p.departed_at > now() - interval '7 days'
         limit p_limit) y), '[]'::json)
$function$;

-- The separate app-invite text is now part of the receipt.
drop trigger if exists loadq_seat_paid_app_invite_trg on public.loadq_seats;
