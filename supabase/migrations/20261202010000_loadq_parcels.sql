-- Colis (packages) on the tablet + passenger email + "who travelled with whom" (Thomas, 2026-12-01).
--   Option A: tapping a free seat opens the form with a Passager / Colis switch.
--   A package TAKES A SEAT, is paid at the SEAT PRICE, by every method a seat accepts
--   (it is a loadq_seats row with kind = 'parcel'; name/phone = the SENDER).
--   The recipient's name and phone are kept on the seat.
--   The principal admin (loadq_raffle_config.lead_admin_id) sees every seat and package per
--   driver with names, phones and email: loadq_lead_trips().
--   Texts to sender/recipient: wording pending Thomas's approval — nothing is sent yet.

alter table public.loadq_seats add column if not exists kind text not null default 'passenger';
alter table public.loadq_seats drop constraint if exists loadq_seats_kind_chk;
alter table public.loadq_seats add constraint loadq_seats_kind_chk check (kind in ('passenger','parcel'));
alter table public.loadq_seats add column if not exists recipient_name text;
alter table public.loadq_seats add column if not exists recipient_phone text;

-- Set the email / package details on seats just opened by loadq_seat_open_many.
create or replace function public.loadq_seat_set_details(p_ids uuid[], p_email text default null, p_kind text default 'passenger',
  p_recipient_name text default null, p_recipient_phone text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := coalesce(nullif(p_kind, ''), 'passenger'); n int;
begin
  if v_kind not in ('passenger','parcel') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if exists (select 1 from loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_kind = 'parcel' and (nullif(btrim(coalesce(p_recipient_name, '')), '') is null) then
    return json_build_object('ok', false, 'error', 'recipient_required'); end if;
  update loadq_seats set
    kind = v_kind,
    passenger_email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), passenger_email),
    recipient_name  = case when v_kind = 'parcel' then btrim(p_recipient_name) end,
    recipient_phone = case when v_kind = 'parcel' then nullif(btrim(coalesce(p_recipient_phone, '')), '') end,
    updated_at = now()
  where id = any(p_ids) and status <> 'released';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
end $$;
revoke all on function public.loadq_seat_set_details(uuid[], text, text, text, text) from public, anon;
grant execute on function public.loadq_seat_set_details(uuid[], text, text, text, text) to authenticated;

-- The seat lists carry the new fields.
create or replace function public.loadq_seats_for_entry(p_entry uuid)
 returns json language sql stable security definer set search_path to 'public' as $function$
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
                 'reference', s.reference, 'paid_at', s.paid_at,
                 'kind', s.kind, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json))
  end
$function$;

create or replace function public.loadq_sheet_seats(p_zone text, p_dest text)
 returns json language sql stable security definer set search_path to 'public' as $function$
  select case when not public.loadq_can_write_list(p_zone)
    then json_build_object('ok', false, 'error', 'not_a_list_writer')
    else json_build_object('ok', true,
      'fee_cents', public.loadq_seat_fee_cents(),
      'cars', coalesce((
        select json_agg(json_build_object(
                 'entry_id', q.id,
                 'capacity', greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0),
                 'fare_cents', coalesce(f.fare_cents, 0),
                 'seats', coalesce((
                   select json_agg(json_build_object(
                            'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name,
                            'phone', s.passenger_phone, 'email', s.passenger_email, 'channel', s.channel,
                            'method', s.method, 'status', s.status,
                            'fare_cents', s.fare_cents, 'reference', s.reference,
                            'paid_at', s.paid_at,
                            'kind', s.kind, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone) order by s.seat_no)
                     from loadq_seats s
                    where s.entry_id = q.id and s.status <> 'released'), '[]'::json)))
          from queue_entries q
          left join vehicles v on v.id = q.vehicle_id
          left join loadq_route_fares f
                 on f.zone_id = q.zone_id and f.destination_region = q.destination_region
         where q.zone_id = p_zone
           and coalesce(q.destination_region,'') = coalesce(p_dest,'')
           and q.status in ('waiting','loading')), '[]'::json))
  end
$function$;

-- A package sender did not travel: no seat-trip (app "claim my trip" / review) for parcels.
create or replace function public.loadq_seat_trip_record()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_digits text; q record;
begin
  if NEW.status <> 'paid' or OLD.status = 'paid' then return NEW; end if;
  if coalesce(NEW.kind, 'passenger') = 'parcel' then return NEW; end if;
  v_digits := nullif(right(regexp_replace(coalesce(NEW.passenger_phone, ''), '\D', '', 'g'), 10), '');
  if v_digits is not null and length(v_digits) <> 10 then v_digits := null; end if;
  select zone_id, destination_region, driver_id into q from public.queue_entries where id = NEW.entry_id;
  insert into public.loadq_seat_trips (seat_id, entry_id, driver_id, zone_id, destination, seat_no, passenger_name,
    phone_digits, passenger_email, passenger_id, fare_cents, method, reference, paid_at)
  values (NEW.id, NEW.entry_id, q.driver_id, q.zone_id, q.destination_region, NEW.seat_no, NEW.passenger_name,
    v_digits, NEW.passenger_email,
    (select p.id from public.passengers p where v_digits is not null
       and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = v_digits order by p.created_at limit 1),
    NEW.fare_cents, NEW.method, coalesce(NEW.group_ref, NEW.reference), coalesce(NEW.paid_at, now()))
  on conflict (seat_id) do nothing;
  return NEW;
exception when others then return NEW;   -- never block a payment on bookkeeping
end $function$;

-- Principal admin only: every car (one queue entry = one trip) with its passengers and packages.
-- p_driver null = all drivers; p_q searches names / phones / emails; newest first.
create or replace function public.loadq_lead_trips(p_driver uuid default null, p_days int default 30, p_q text default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_d text;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  v_d := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return json_build_object('ok', true, 'trips', coalesce((
    select json_agg(t order by t.at desc) from (
      select q.id as entry_id, d.full_name as driver, d.phone as driver_phone,
             concat_ws(' ', ve.make, ve.model, ve.plate) as car,
             q.zone_id, coalesce(z.name, q.zone_id) as zone_name, q.destination_region as destination, q.status,
             coalesce(q.load_start_at, min(s.created_at)) as at,
             json_agg(json_build_object('seat_no', s.seat_no, 'kind', s.kind, 'name', s.passenger_name,
               'phone', s.passenger_phone, 'email', s.passenger_email,
               'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
               'status', s.status, 'method', s.method, 'fare_cents', s.fare_cents, 'reference', coalesce(s.group_ref, s.reference),
               'created_at', s.created_at) order by s.seat_no) as seats
        from loadq_seats s
        join queue_entries q on q.id = s.entry_id
        join drivers d on d.id = q.driver_id
        left join vehicles ve on ve.id = q.vehicle_id
        left join zones z on z.id = q.zone_id
       where s.status <> 'released'
         and s.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)))
         and (p_driver is null or q.driver_id = p_driver)
       group by q.id, d.full_name, d.phone, ve.make, ve.model, ve.plate, z.name
      having v_q is null or bool_or(
               d.full_name ilike '%'||v_q||'%' or s.passenger_name ilike '%'||v_q||'%' or s.recipient_name ilike '%'||v_q||'%'
            or s.passenger_email ilike '%'||v_q||'%'
            or (v_d is not null and length(v_d) >= 3 and (regexp_replace(coalesce(s.passenger_phone,''),'\D','','g') like '%'||v_d||'%'
                 or regexp_replace(coalesce(s.recipient_phone,''),'\D','','g') like '%'||v_d||'%'
                 or regexp_replace(coalesce(d.phone,''),'\D','','g') like '%'||v_d||'%')))
       limit 300) t), '[]'::json));
end $$;
revoke all on function public.loadq_lead_trips(uuid, int, text) from public, anon;
grant execute on function public.loadq_lead_trips(uuid, int, text) to authenticated;
