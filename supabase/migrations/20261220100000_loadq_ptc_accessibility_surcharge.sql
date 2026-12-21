-- PTC licence (City of Ottawa): the voluntary $0.12 per-trip accessibility surcharge. Thomas 2026-12-20: "show on
-- receipt" — the passenger pays it: every PASSENGER seat costs its route fare + the surcharge, which is disclosed before
-- acceptance and itemised on the receipt. Parcels are not passenger trips: no surcharge. The separate $0.12 City trip fee
-- is LoadQ's (licence fee), counted for the City report, not added to the passenger's price.
alter table public.loadq_seats add column if not exists surcharge_cents integer not null default 0;
insert into public.loadq_settings (key, value) values ('ptc_passenger_surcharge_on', '1')
on conflict (key) do update set value = excluded.value;

create or replace function public.loadq__pax_surcharge_cents() returns integer
language sql stable security definer set search_path to 'public' as $$
  select case when coalesce(public.loadq_setting('ptc_passenger_surcharge_on'), '0') = '1'
              then public.loadq_setting_int('city_accessibility_surcharge_cents', 12) else 0 end
$$;
grant execute on function public.loadq__pax_surcharge_cents() to authenticated;

CREATE OR REPLACE FUNCTION public.loadq_seat_open(p_entry uuid, p_seat_no integer, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_channel text DEFAULT 'point'::text, p_request uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_fare int; v_id uuid; v_ref text; v_taken int; v_sur int := public.loadq__pax_surcharge_cents();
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

  v_ref := public.loadq_seat_reference();
  insert into loadq_seats(entry_id, seat_no, passenger_name, passenger_phone, request_id,
                          channel, status, fare_cents, fee_cents, reference, created_by, surcharge_cents)
  values (p_entry, p_seat_no, nullif(btrim(coalesce(p_name,'')),''),
          nullif(regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'),''),
          p_request, case when p_channel = 'app' then 'app' else 'point' end,
          'awaiting', v_fare + v_sur, public.loadq_seat_fee_cents(), v_ref, auth.uid(), v_sur)
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id, 'reference', v_ref,
                           'fare_cents', v_fare + v_sur, 'surcharge_cents', v_sur, 'fee_cents', public.loadq_seat_fee_cents());
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_set_details(p_ids uuid[], p_email text DEFAULT NULL::text, p_kind text DEFAULT 'passenger'::text, p_recipient_name text DEFAULT NULL::text, p_recipient_phone text DEFAULT NULL::text, p_dropoff text DEFAULT NULL::text, p_recipient_email text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_kind text := coalesce(nullif(p_kind, ''), 'passenger'); n int;
begin
  if v_kind not in ('passenger','parcel') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if exists (select 1 from loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_kind = 'parcel' and (nullif(btrim(coalesce(p_recipient_name, '')), '') is null) then
    return json_build_object('ok', false, 'error', 'recipient_required'); end if;
  update loadq_seats set
    kind = v_kind,
    -- a parcel is not a passenger trip: no accessibility surcharge (2026-12-20)
    fare_cents      = case when v_kind = 'parcel' then fare_cents - surcharge_cents else fare_cents end,
    surcharge_cents = case when v_kind = 'parcel' then 0 else surcharge_cents end,
    passenger_email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), passenger_email),
    recipient_name  = case when v_kind = 'parcel' then btrim(p_recipient_name) end,
    recipient_phone = case when v_kind = 'parcel' then nullif(btrim(coalesce(p_recipient_phone, '')), '') end,
    recipient_email = case when v_kind = 'parcel' then nullif(lower(btrim(coalesce(p_recipient_email, ''))), '') end,
    -- A passenger has no hand-over point; switching a seat back clears it.
    -- Omitting p_dropoff on a parcel leaves whatever is already there.
    dropoff_note    = case when v_kind <> 'parcel' then null
                           when p_dropoff is null then dropoff_note
                           else nullif(btrim(p_dropoff), '') end,
    updated_at = now()
  where id = any(p_ids) and status <> 'released';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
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
  update public.loadq_seats set fare_cents = p_cents + surcharge_cents, updated_at = now() where id = any(p_ids) and status = 'awaiting';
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
  update loadq_seats set fare_cents = b.price_cents, surcharge_cents = 0, dropoff_note = coalesce(b.note, dropoff_note), updated_at = now()
   where id = any(p_seat_ids) and kind = 'parcel' and status = 'awaiting' and created_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'no_seat'); end if;
  update loadq_parcel_bookings set status = 'dropped', seat_id = p_seat_ids[1], dropped_at = now(), dropped_by = auth.uid(), updated_at = now()
   where id = b.id;
  return jsonb_build_object('ok', true, 'price_cents', b.price_cents, 'seats', n);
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
      'estimate_cents', coalesce(f.fare_cents, 0) + public.loadq__pax_surcharge_cents(),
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
  v_fare := v_fare + public.loadq__pax_surcharge_cents()::numeric / 100;   -- accessibility surcharge (2026-12-20)
  -- Loading car: 15-min no-show clock. Standby car: open hold until it loads.
  v_hold := case when qe.status = 'loading' then now() + interval '15 minutes' else null end;
  insert into public.trips (passenger_id, driver_id, zone_id, queue_entry_id, destination_region, seats, pay_mode, status, hold_expires_at, price_paid)
  values (auth.uid(), qe.driver_id, qe.zone_id, p_queue_entry_id, qe.destination_region, p_seats, 'on_board', 'held', v_hold, v_fare)
  returning id into v_trip;
  update public.queue_entries set seats_locked = coalesce(seats_locked,0) + p_seats where id=p_queue_entry_id;
  return json_build_object('trip_id',v_trip,'hold_expires_at',v_hold,'seats',p_seats,'seats_left',v_left-p_seats);
end $function$;

