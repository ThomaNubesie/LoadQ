-- A car marked gone stays editable for 3 hours (Thomas, 2026-12-13: "even when a driver is marked gone there should still be
-- possibility to edit till after 3 hours - so add remove passengers etc."). Adding and removing passengers on a departed
-- car is refused after 3 h, except for the principal admin. Payment, unpaid and move were already open after departure.
-- The driver's departure totals follow the seats (loadq_seats_payout_refresh trigger).
create or replace function public.loadq_seat_departed_locked(p_entry uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select not public.loadq_sheet_is_lead()
     and exists (select 1 from public.loadq_payouts p where coalesce(p.entry_ref, p.entry_id) = p_entry
                   and p.departed_at is not null and p.departed_at < now() - interval '3 hours')
$$;
revoke all on function public.loadq_seat_departed_locked(uuid) from public, anon;
grant execute on function public.loadq_seat_departed_locked(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.loadq_seat_open_many(p_entry uuid, p_first integer, p_count integer, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_free int[]; v_pick int[]; n int; r json; ids uuid[] := '{}'; v_group text; v_total int := 0;
begin
  if not public.loadq_seat_may_manage(p_entry) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if public.loadq_seat_departed_locked(p_entry) then return json_build_object('ok', false, 'error', 'departed_over_3h'); end if;
  if coalesce(p_count, 0) < 1 then return json_build_object('ok', false, 'error', 'bad_count'); end if;
  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0) into v_cap
    from queue_entries q left join vehicles v on v.id = q.vehicle_id where q.id = p_entry;
  if coalesce(v_cap, 0) = 0 then return json_build_object('ok', false, 'error', 'no_vehicle_on_entry'); end if;

  select array_agg(g order by (g < coalesce(p_first, 1)), g) into v_free
    from generate_series(1, v_cap) g
   where not exists (select 1 from loadq_seats s where s.entry_id = p_entry and s.seat_no = g and s.status <> 'released');
  if coalesce(array_length(v_free, 1), 0) < p_count then
    return json_build_object('ok', false, 'error', 'not_enough_seats', 'free', coalesce(array_length(v_free, 1), 0)); end if;
  v_pick := v_free[1:p_count];

  foreach n in array v_pick loop
    r := public.loadq_seat_open(p_entry, n, p_name, p_phone, 'point', null);
    if not coalesce((r->>'ok')::boolean, false) then
      raise exception 'seat_open_failed:%', coalesce(r->>'error', '?');   -- all or none
    end if;
    ids := ids || (r->>'id')::uuid;
    v_total := v_total + (r->>'fare_cents')::int;
    if v_group is null then v_group := r->>'reference'; end if;
  end loop;
  if p_count > 1 then
    update loadq_seats set group_ref = v_group where id = any(ids);
  end if;
  return json_build_object('ok', true, 'ids', to_json(ids), 'seat_nos', to_json(v_pick),
    'reference', v_group, 'total_cents', v_total, 'count', p_count);
exception when others then
  return json_build_object('ok', false, 'error', replace(sqlerrm, 'seat_open_failed:', ''));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_open(p_entry uuid, p_seat_no integer, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_channel text DEFAULT 'point'::text, p_request uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_fare int; v_id uuid; v_ref text; v_taken int;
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
                          channel, status, fare_cents, fee_cents, reference, created_by)
  values (p_entry, p_seat_no, nullif(btrim(coalesce(p_name,'')),''),
          nullif(regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'),''),
          p_request, case when p_channel = 'app' then 'app' else 'point' end,
          'awaiting', v_fare, public.loadq_seat_fee_cents(), v_ref, auth.uid())
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id, 'reference', v_ref,
                           'fare_cents', v_fare, 'fee_cents', public.loadq_seat_fee_cents());
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_release(p_seat uuid, p_reason text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_code text; v_sent boolean := false;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if public.loadq_seat_departed_locked(s.entry_id) then return json_build_object('ok', false, 'error', 'departed_over_3h'); end if;
  -- A paid seat is money received; releasing it is a refund decision, not a tap on a tablet.
  if s.status = 'paid' then
    return json_build_object('ok', false, 'error', 'seat_is_paid',
      'detail', 'Refund it before releasing — the passenger has already paid LoadQ.'); end if;

  -- A known code gets a proper sentence; anything else (including the old
  -- "libérée sur la feuille") still releases the seat, and the client is told
  -- plainly that it was released without the raw note being quoted at them.
  select code into v_code from public.loadq_seat_release_reason
   where code = btrim(lower(coalesce(p_reason,''))) and active;

  update public.loadq_seats
     set status='released', released_at=now(), released_reason=v_code, updated_at=now()
   where id = p_seat;

  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_release', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, s.reference, coalesce(v_code, p_reason)))
     from public.queue_entries qe where qe.id = s.entry_id;

  v_sent := public.loadq__send_release_sms(p_seat);
  return json_build_object('ok', true, 'reason', v_code, 'texted', v_sent,
    'preview', public.loadq_seat_release_text(p_seat));
end $function$;
