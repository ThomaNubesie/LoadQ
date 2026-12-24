-- 2026-12-24 (Thomas: "it should respect origin tax rate"): the seat / parcel tax follows the province of the lot the
-- trip starts from, as door-to-door already does — Ontario 13 % HST, Moncton (NB) 15 % HST, Québec 14,975 % GST+QST.
-- seat_tax_pct = 0 still turns the seat tax off. Labels go to the texts, the tablet and the app.
create or replace function public.loadq__tax_rate_zone(p_zone text) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select case when coalesce(nullif(public.loadq_setting('seat_tax_pct'), ''), '13') = '0' then 0
    else case lower(coalesce((select z.region from public.zones z where z.id = p_zone), 'ottawa'))
      when 'ottawa' then 0.13 when 'toronto' then 0.13 when 'kingston' then 0.13
      when 'moncton' then 0.15
      else 0.14975 end end
$$;
create or replace function public.loadq__tax_label_zone(p_zone text, p_lang text default 'fr') returns text
language sql stable security definer set search_path to 'public' as $$
  select case public.loadq__tax_rate_zone(p_zone)
    when 0.13 then case when p_lang = 'en' then 'HST 13%' else 'TVH 13 %' end
    when 0.15 then case when p_lang = 'en' then 'HST 15%' else 'TVH 15 %' end
    when 0 then ''
    else case when p_lang = 'en' then 'GST + QST 14.975%' else 'TPS + TVQ 14,975 %' end end
$$;
create or replace function public.loadq__seat_tax_cents(p_base integer, p_zone text) returns integer
language sql stable security definer set search_path to 'public' as $$
  select greatest(0, round(coalesce(p_base, 0) * public.loadq__tax_rate_zone(p_zone)))::int
$$;
-- one call for the app: the tax on a rate at a lot, with its labels
create or replace function public.loadq_tax_for(p_zone text, p_base integer) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('tax_cents', public.loadq__seat_tax_cents(p_base, p_zone), 'rate', public.loadq__tax_rate_zone(p_zone),
    'label_fr', public.loadq__tax_label_zone(p_zone, 'fr'), 'label_en', public.loadq__tax_label_zone(p_zone, 'en'))
$$;
grant execute on function public.loadq__tax_rate_zone(text), public.loadq__tax_label_zone(text, text),
  public.loadq__seat_tax_cents(integer, text), public.loadq_tax_for(text, integer) to authenticated;
-- the old one-argument form (13 %) stays for app versions not yet updated
CREATE OR REPLACE FUNCTION public.loadq_seat_open(p_entry uuid, p_seat_no integer, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_channel text DEFAULT 'point'::text, p_request uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_fare int; v_id uuid; v_ref text; v_taken int; v_sur int := public.loadq__pax_surcharge_cents(); v_tax int;
begin
  if public.loadq_seat_departed_locked(p_entry) then return json_build_object('ok', false, 'error', 'departed_over_3h'); end if;
  if not public.loadq_seat_may_manage(p_entry) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0) - 1, 0),
         coalesce((select f.fare_cents from loadq_route_fares f
                    where f.zone_id = q.zone_id and f.destination_region = q.destination_region), 0)
    into v_cap, v_fare
    from queue_entries q left join vehicles v on v.id = q.vehicle_id where q.id = p_entry;
  if v_cap = 0 then return json_build_object('ok', false, 'error', 'no_vehicle_on_entry'); end if;
  if p_seat_no < 1 or p_seat_no > v_cap then
    return json_build_object('ok', false, 'error', 'seat_out_of_range', 'capacity', v_cap); end if;
  if v_fare = 0 then
    return json_build_object('ok', false, 'error', 'no_fare_for_route'); end if;

  select count(*) into v_taken from loadq_seats
   where entry_id = p_entry and seat_no = p_seat_no and status <> 'released';
  if v_taken > 0 then return json_build_object('ok', false, 'error', 'seat_taken'); end if;

  v_tax := public.loadq__seat_tax_cents(v_fare, (select qz.zone_id from public.queue_entries qz where qz.id = p_entry));   -- 13 % HST on the rate (2026-12-24)
  v_ref := public.loadq_seat_reference();
  insert into loadq_seats(entry_id, seat_no, passenger_name, passenger_phone, request_id,
                          channel, status, fare_cents, fee_cents, reference, created_by, surcharge_cents, tax_cents)
  values (p_entry, p_seat_no, nullif(btrim(coalesce(p_name,'')),''),
          nullif(regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'),''),
          p_request, case when p_channel = 'app' then 'app' else 'point' end,
          'awaiting', v_fare + v_sur + v_tax, public.loadq_seat_fee_cents(), v_ref, auth.uid(), v_sur, v_tax)
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id, 'reference', v_ref,
                           'fare_cents', v_fare + v_sur + v_tax, 'surcharge_cents', v_sur, 'tax_cents', v_tax, 'fee_cents', public.loadq_seat_fee_cents());
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_set_price(p_ids uuid[], p_cents integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int; s record;
begin
  if not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  if p_cents is null or p_cents < 0 or p_cents > 100000 then return json_build_object('ok', false, 'error', 'bad_price'); end if;
  -- the price typed is the rate; the accessibility surcharge stays on top (2026-12-20)
  -- 2026-12-24: the price typed is the rate before tax; 13 % HST goes on top
  update public.loadq_seats set fare_cents = p_cents + surcharge_cents + public.loadq__seat_tax_cents(p_cents, coalesce(zone_id, (select qx.zone_id from public.queue_entries qx where qx.id = entry_id))),
         tax_cents = public.loadq__seat_tax_cents(p_cents, coalesce(zone_id, (select qx.zone_id from public.queue_entries qx where qx.id = entry_id))), updated_at = now() where id = any(p_ids) and status = 'awaiting';
  get diagnostics n = row_count;
  select * into s from public.loadq_seats where id = p_ids[1];
  perform public.loadq_log(s.zone_id, s.destination, 'seat_price', s.driver_id, null, null, null, n, false,
    concat_ws(' · ', s.passenger_name, (p_cents / 100.0)::numeric(10,2)::text || ' $', coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true, 'updated', n);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_parcel_booking_attach(p_code text, p_seat_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; n int;
begin
  if not public.loadq__may_take_parcels() then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into b from loadq_parcel_bookings where code = upper(btrim(p_code)) and status = 'booked' for update;
  if b.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update loadq_seats set fare_cents = b.price_cents + public.loadq__seat_tax_cents(b.price_cents, coalesce(zone_id, (select qx.zone_id from public.queue_entries qx where qx.id = entry_id))) + public.loadq__pax_surcharge_cents(), tax_cents = public.loadq__seat_tax_cents(b.price_cents, coalesce(zone_id, (select qx.zone_id from public.queue_entries qx where qx.id = entry_id))), surcharge_cents = public.loadq__pax_surcharge_cents(), dropoff_note = coalesce(b.note, dropoff_note), updated_at = now()
   where id = any(p_seat_ids) and kind = 'parcel' and status = 'awaiting' and created_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'no_seat'); end if;
  update loadq_parcel_bookings set status = 'dropped', seat_id = p_seat_ids[1], dropped_at = now(), dropped_by = auth.uid(), updated_at = now()
   where id = b.id;
  return jsonb_build_object('ok', true, 'price_cents', b.price_cents, 'seats', n);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_reserve_seat(p_queue_entry_id uuid, p_seats integer DEFAULT 1)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare qe public.queue_entries; v public.vehicles; v_left int; v_trip uuid; v_hold timestamptz; v_fare numeric;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  select * into qe from public.queue_entries where id=p_queue_entry_id for update;
  if qe.id is null then raise exception 'car_not_found'; end if;
  if qe.status not in ('loading','waiting') then raise exception 'not_loading_car'; end if;
  select * into v from public.vehicles where id=qe.vehicle_id;
  v_left := coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - coalesce(qe.seats_locked,0);
  if p_seats < 1 or p_seats > v_left then raise exception 'seats_full'; end if;
  if exists(select 1 from public.trips where passenger_id=auth.uid() and queue_entry_id=p_queue_entry_id and status in ('held','boarded')) then
    raise exception 'already_reserved';
  end if;
  select coalesce(
    (select f.fare_cents::numeric/100 from public.loadq_route_fares f
       where f.zone_id=qe.zone_id and f.destination_region=qe.destination_region),
    (select max(t.price_paid) from public.trips t
       where t.zone_id=qe.zone_id and t.destination_region=qe.destination_region and t.price_paid is not null)
  ) into v_fare;
  if v_fare is null then raise exception 'route_not_priced'; end if;
  -- 13 % HST on the rate (2026-12-24), then the accessibility surcharge (2026-12-20)
  v_fare := v_fare + public.loadq__seat_tax_cents((v_fare * 100)::int, qe.zone_id)::numeric / 100 + public.loadq__pax_surcharge_cents()::numeric / 100;
  -- Loading car: 15-min no-show clock. Standby car: open hold until it loads.
  v_hold := case when qe.status = 'loading' then now() + interval '15 minutes' else null end;
  insert into public.trips (passenger_id, driver_id, zone_id, queue_entry_id, destination_region, seats, pay_mode, status, hold_expires_at, price_paid)
  values (auth.uid(), qe.driver_id, qe.zone_id, p_queue_entry_id, qe.destination_region, p_seats, 'on_board', 'held', v_hold, v_fare)
  returning id into v_trip;
  update public.queue_entries set seats_locked = coalesce(seats_locked,0) + p_seats where id=p_queue_entry_id;
  return json_build_object('trip_id',v_trip,'hold_expires_at',v_hold,'seats',p_seats,'seats_left',v_left-p_seats);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_disclosure(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage(p_entry)
    then json_build_object('ok', false, 'error', 'forbidden')
    else (select json_build_object(
      'ok', true,
      'driver_first', split_part(btrim(coalesce(d.full_name,'')), ' ', 1),
      'driver_photo', d.avatar_url,
      'driver_rating', d.rating_avg,
      'make', v.make, 'model', v.model, 'colour', v.color, 'plate', v.plate,
      'year', v.year,
      'rate_cents', coalesce(f.fare_cents, 0),
      -- what the passenger pays on top of the rate: the accessibility surcharge (the City trip fee is LoadQ's)
      'surcharge_cents', public.loadq__pax_surcharge_cents(),
      'tax_label_fr', public.loadq__tax_label_zone(q.zone_id, 'fr'), 'tax_label_en', public.loadq__tax_label_zone(q.zone_id, 'en'),
      'tax_cents', public.loadq__seat_tax_cents(coalesce(f.fare_cents, 0), q.zone_id),
      'estimate_cents', coalesce(f.fare_cents, 0) + public.loadq__seat_tax_cents(coalesce(f.fare_cents, 0), q.zone_id) + public.loadq__pax_surcharge_cents(),
      'distance_km', f.distance_km, 'duration_minutes', f.duration_minutes,
      'origin', coalesce(z.address, z.name, q.zone_id),
      'destination', q.destination_region)
      from queue_entries q
      join drivers d on d.id = q.driver_id
      left join vehicles v on v.id = q.vehicle_id
      left join zones z on z.id = q.zone_id
      left join loadq_route_fares f
             on f.zone_id = q.zone_id and f.destination_region = q.destination_region
     where q.id = p_entry) end
$function$;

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
    'tax_label_fr', public.loadq__tax_label_zone(qe.zone_id, 'fr'), 'tax_label_en', public.loadq__tax_label_zone(qe.zone_id, 'en'),
    'pay_to_driver', s.paid_to_driver,
    'pay_to', case when s.paid_to_driver then public.loadq_driver_interac_to(qe.driver_id) end)
  from public.loadq_seats s
  join public.queue_entries qe on qe.id = s.entry_id
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.destinations ds on ds.code = qe.destination_region
  where s.id = p_seat;
$function$;

