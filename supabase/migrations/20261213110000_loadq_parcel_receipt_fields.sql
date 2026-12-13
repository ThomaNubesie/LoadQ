-- Feed the parcel receipt: both edge functions need fields the RPCs never returned.
--
-- loadq-receipt-card draws the card and loadq-passenger-receipt sends it. Both now
-- treat a parcel differently (title « Reçu de colis », both parties with phones, a
-- Remise row, and a second SMS to the recipient) — none of which is possible while
-- the data stops at a name.

-- The card: phones for both parties, and where the parcel is handed over.
create or replace function public.loadq_receipt_card_data(p_seat uuid default null, p_ledger uuid default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare s public.loadq_seats; l public.loadq_customer_ledger; p public.loadq_payouts;
begin
  if p_ledger is not null then
    select * into l from public.loadq_customer_ledger where id = p_ledger and kind in ('credit','refund');
    if l.id is null then return null; end if;
    select * into s from public.loadq_seats where id = l.seat_id;
  else
    select * into s from public.loadq_seats where id = p_seat;
    if s.id is null then return null; end if;
  end if;
  select * into p from public.loadq_payouts where entry_ref = s.entry_ref;
  return json_build_object(
    'kind', coalesce(l.kind, 'trip'),
    'name', coalesce(l.name, s.passenger_name),
    'amount_cents', coalesce(l.amount_cents,
       (select sum(x.fare_cents) from public.loadq_seats x where x.status = 'paid' and (x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref)))),
    'method', coalesce(l.method, s.method),
    'methods', (select array_agg(distinct x.method) from public.loadq_seats x where x.status = 'paid' and (x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref))),
    'reference', coalesce(l.reference, s.group_ref, s.reference),
    'receipt_ref', l.receipt_ref,
    'issued_at', coalesce(l.created_at, p.departed_at, s.paid_at, s.created_at),
    'trip_at', coalesce(p.departed_at, s.created_at),
    'seat_nos', (select array_agg(x.seat_no order by x.seat_no) from public.loadq_seats x
                  where x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref)),
    'kind_seat', s.kind,
    'zone_name', coalesce((select name from public.zones where id = s.zone_id), s.zone_id),
    'city', initcap(split_part(coalesce(s.zone_id, ''), '-', 1)),
    'destination', s.destination,
    'driver', coalesce(p.driver_name, (select full_name from public.drivers where id = s.driver_id)),
    'car', coalesce(p.vehicle_desc, (select concat_ws(' ', v.make, v.model) from public.vehicles v where v.id = s.vehicle_id)),
    'color', (select v.color from public.vehicles v where v.id = s.vehicle_id),
    'plate', coalesce(p.plate, (select v.plate from public.vehicles v where v.id = s.vehicle_id)),
    'recipient', s.recipient_name,
    -- new 2026-12-13
    'sender_phone', s.passenger_phone,
    'recipient_phone', s.recipient_phone,
    'dropoff', s.dropoff_note);
end $$;

-- The sender: kind, the other party and the hand-over point, so a parcel can be
-- worded as a parcel and texted to both. Everything else is untouched.
create or replace function public.loadq_seat_receipts_due(p_limit integer default 50)
returns json language sql stable security definer set search_path = public as $$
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
                 'vehicle', p.vehicle_desc, 'plate', p.plate,
                 -- new 2026-12-13: a parcel receipts both parties
                 'kind_seat', coalesce(s.kind,'passenger'),
                 'recipient_name', s.recipient_name,
                 'recipient_phone', s.recipient_phone,
                 'dropoff_note', s.dropoff_note) as x
          from loadq_seats s
          join loadq_payouts p on p.entry_ref = s.entry_ref
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where (s.status = 'paid'
                or (s.status = 'awaiting' and p.departed_at >= coalesce(nullif(public.loadq_setting('departure_receipt_from'), '')::timestamptz, 'infinity')))
           and s.receipt_sent_at is null and s.receipt_attempts < 5
           and p.departed_at is not null and p.departed_at > now() - interval '7 days'
         limit p_limit) y), '[]'::json)
$$;
