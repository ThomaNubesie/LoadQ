-- Parcels: where it goes and who pays (Thomas, 2026-12-10: "loadq package should include destination - the loadq lots and
-- precise address if needed by customer. who pays recipient sender or split - driver should get these details on his
-- my loading").
--   * drop-off = a LoadQ lot in the car's destination city, plus a precise address when the client asks for it;
--   * payer = sender, recipient, or split between them;
--   * the seat lists (tablet, Départs, driver's My Loading) carry them.
alter table public.loadq_seats add column if not exists parcel_dropoff_zone text references public.zones(id);
alter table public.loadq_seats add column if not exists parcel_dropoff_address text;
alter table public.loadq_seats add column if not exists parcel_payer text check (parcel_payer in ('sender', 'recipient', 'split'));

-- The lots a parcel can be dropped at: active lots in the car's destination city.
create or replace function public.loadq_parcel_dropoff_lots(p_entry uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_seat_may_manage(p_entry) then '[]'::json else coalesce((
    select json_agg(json_build_object('id', z.id, 'name', z.name, 'address', z.address) order by z.name)
      from public.zones z join public.queue_entries q on q.id = p_entry
     where z.is_active and z.region = q.destination_region), '[]'::json) end
$$;
revoke all on function public.loadq_parcel_dropoff_lots(uuid) from public, anon;
grant execute on function public.loadq_parcel_dropoff_lots(uuid) to authenticated;

create or replace function public.loadq_seat_set_parcel(p_ids uuid[], p_dropoff_zone text, p_address text, p_payer text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if p_payer is not null and p_payer not in ('sender', 'recipient', 'split') then return json_build_object('ok', false, 'error', 'bad_payer'); end if;
  if exists (select 1 from public.loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_dropoff_zone is not null and not exists (select 1 from public.zones where id = p_dropoff_zone) then
    return json_build_object('ok', false, 'error', 'bad_lot'); end if;
  update public.loadq_seats set parcel_dropoff_zone = p_dropoff_zone, parcel_dropoff_address = nullif(btrim(coalesce(p_address, '')), ''),
         parcel_payer = p_payer, updated_at = now()
   where id = any(p_ids) and kind = 'parcel';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
end $$;
revoke all on function public.loadq_seat_set_parcel(uuid[], text, text, text) from public, anon;
grant execute on function public.loadq_seat_set_parcel(uuid[], text, text, text) to authenticated;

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
                 'parcel_dropoff_lot_address', (select z.address from zones z where z.id = s.parcel_dropoff_zone),
                 'parcel_address', s.parcel_dropoff_address, 'parcel_payer', s.parcel_payer) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json))
  end
$function$;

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
           'parcel_dropoff_lot_address', (select z.address from zones z where z.id = s.parcel_dropoff_zone),
           'parcel_address', s.parcel_dropoff_address, 'parcel_payer', s.parcel_payer) order by s.seat_no), '[]'::json)
    from loadq_seats s where s.entry_ref = p_entry_ref and s.status <> 'released'
$function$;
