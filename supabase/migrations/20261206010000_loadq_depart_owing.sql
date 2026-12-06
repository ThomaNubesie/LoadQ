-- A car may leave with passengers who still owe (Thomas, 2026-12-06):
--   "i need to be able to release the vehicle with payment method marked ... the driver will
--    collect on the way. there should be a drivers list with their departures and client list with
--    those who have paid and not paid. it can be updated even after departure to paid or not paid
--    or clients moved to another vehicle."
--
-- Rules after this migration:
--   * Departure is refused only for an unpaid seat with NO payment method chosen (Interac / Comptant).
--     An unpaid seat with a method leaves "owing"; the driver collects on the way.
--   * The payout row is still created at departure, but it is no longer frozen while it is 'due' and
--     unsent: any change to a seat (paid / not paid / moved / paid to the driver) recomputes it.
--   * After departure a seat can be: marked paid (Interac to LoadQ, or collected by the driver —
--     cash or Interac), put back to not paid, or moved to another car on the same line (one still on
--     the line, or one that already left today).
--   * Writers/admins do all of it on the sheet's "Départs" list; the driver sees their own clients and
--     confirms what they collected in the app.

-- 1. Seats that block a departure: unpaid AND no payment method chosen.
create or replace function public.loadq_entry_unmarked_seats(p_entry uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select json_agg(json_build_object('seat_no', s.seat_no, 'name', s.passenger_name,
                                      'reference', coalesce(s.group_ref, s.reference), 'fare_cents', s.fare_cents)
                    order by s.seat_no)
      from loadq_seats s where s.entry_id = p_entry and s.status = 'awaiting' and s.pay_intent is null), '[]'::json)
$$;
revoke all on function public.loadq_entry_unmarked_seats(uuid) from public, anon, authenticated;

-- 2. Recompute a departed car's payout from its seats, while it has not been paid out.
create or replace function public.loadq__payout_refresh(p_entry_ref uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p public.loadq_payouts; v_seats int; v_gross int; v_fee int; v_tax int; v_card int;
        v_card_seats int; v_card_fare int; v_col int;
begin
  if p_entry_ref is null then return; end if;
  select * into p from loadq_payouts where coalesce(entry_ref, entry_id) = p_entry_ref for update;
  if p.id is null or p.status <> 'due' or p.sent_at is not null then return; end if;

  select count(*), coalesce(sum(fare_cents),0), coalesce(sum(fee_cents),0),
         coalesce(sum(fare_cents) filter (where paid_to_driver),0)
    into v_seats, v_gross, v_fee, v_col
    from loadq_seats where entry_ref = p_entry_ref and status = 'paid';
  v_tax := public.loadq_tax_within(v_fee, p.tax_region);
  select count(*), coalesce(sum(fare_cents),0) into v_card_seats, v_card_fare
    from loadq_seats where entry_ref = p_entry_ref and status = 'paid' and method = 'card';
  v_card := round(v_card_fare * coalesce(nullif(public.loadq_setting('card_cost_ppm'),'')::int, 0) / 1000000.0)::int
          + v_card_seats * coalesce(nullif(public.loadq_setting('card_cost_fixed_cents'),'')::int, 0);

  update loadq_payouts
     set seats = v_seats, gross_cents = v_gross, fee_cents = v_fee,
         fee_tax_cents = v_tax, fee_net_cents = v_fee - v_tax,
         card_cost_cents = v_card,
         platform_net_cents = (v_fee - v_tax) - coalesce(trip_cost_cents,0) - v_card,
         driver_collected_cents = v_col,
         net_cents = v_gross - v_fee + coalesce(adjust_cents,0) - v_col
   where id = p.id;
end $$;
revoke all on function public.loadq__payout_refresh(uuid) from public, anon, authenticated;

create or replace function public.loadq_seats_payout_refresh_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.loadq__payout_refresh(OLD.entry_ref);
  if NEW.entry_ref is distinct from OLD.entry_ref then perform public.loadq__payout_refresh(NEW.entry_ref); end if;
  return null;
exception when others then return null;   -- bookkeeping never blocks a seat change
end $$;
drop trigger if exists loadq_seats_payout_refresh on public.loadq_seats;
create trigger loadq_seats_payout_refresh
  after update of status, method, paid_to_driver, entry_ref, fare_cents, fee_cents on public.loadq_seats
  for each row execute function public.loadq_seats_payout_refresh_trg();

-- 3. Departure: the payout is made from the paid seats; owing seats no longer stop it
--    (they used to make this return an error, which loadq_admin_depart ignored — so an app
--    departure with an unpaid seat left the car with no payout at all).
create or replace function public.loadq_close_departure(p_entry uuid)
 returns json language plpgsql security definer set search_path to 'public' as $function$
declare v_id uuid; q record;
        v_seats int; v_gross int; v_fee int; v_tax int; v_region text; v_label text;
        v_trip int; v_trip_itc int; v_card int; v_card_seats int; v_card_fare int;
        v_km int; v_mins int;
begin
  if not public.loadq_seat_may_manage(p_entry) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;

  select id into v_id from loadq_payouts where entry_id = p_entry;
  if v_id is not null then
    return json_build_object('ok', true, 'already', true,
                             'receipt', public.loadq_departure_receipt(p_entry)); end if;

  select qe.driver_id, qe.zone_id, qe.destination_region,
         d.full_name, d.phone,
         trim(concat_ws(' ', v.year::text, v.make, v.model)) as car, v.plate
    into q
    from queue_entries qe
    join drivers d on d.id = qe.driver_id
    left join vehicles v on v.id = qe.vehicle_id
   where qe.id = p_entry;
  if q.driver_id is null then return json_build_object('ok', false, 'error', 'no_driver'); end if;

  select count(*), coalesce(sum(fare_cents),0), coalesce(sum(fee_cents),0)
    into v_seats, v_gross, v_fee
    from loadq_seats where entry_id = p_entry and status = 'paid';

  select f.distance_km, f.duration_minutes into v_km, v_mins
    from loadq_route_fares f
   where f.zone_id = q.zone_id and f.destination_region = q.destination_region;

  v_region := split_part(q.zone_id, '-', 1);
  select label into v_label from loadq_tax_rates where region = v_region;
  v_tax := public.loadq_tax_within(v_fee, v_region);

  v_trip := coalesce(nullif(public.loadq_setting('trip_cost_cents'),'')::int, 0);
  v_trip_itc := case when lower(coalesce(public.loadq_setting('trip_cost_taxable'),'false')) = 'true'
                     then public.loadq_tax_within(v_trip, v_region) else 0 end;

  select count(*), coalesce(sum(fare_cents),0) into v_card_seats, v_card_fare
    from loadq_seats where entry_id = p_entry and status = 'paid' and method = 'card';
  v_card := round(v_card_fare * coalesce(nullif(public.loadq_setting('card_cost_ppm'),'')::int, 0) / 1000000.0)::int
          + v_card_seats * coalesce(nullif(public.loadq_setting('card_cost_fixed_cents'),'')::int, 0);

  insert into loadq_payouts(entry_id, driver_id, seats, gross_cents, fee_cents, net_cents,
                            status, departed_at, zone_id, destination, driver_name,
                            driver_phone, vehicle_desc, plate, tax_region, tax_label,
                            fee_tax_cents, fee_net_cents,
                            trip_cost_cents, trip_cost_itc_cents, card_cost_cents, platform_net_cents,
                            distance_km, duration_minutes)
  values (p_entry, q.driver_id, v_seats, v_gross, v_fee, v_gross - v_fee,
          'due', now(), q.zone_id, q.destination_region, q.full_name,
          q.phone, nullif(q.car,''), q.plate, v_region,
          coalesce(v_label,'HST 13% (ON)'), v_tax, v_fee - v_tax,
          v_trip, v_trip_itc, v_card, (v_fee - v_tax) - v_trip - v_card,
          v_km, v_mins);

  return json_build_object('ok', true, 'receipt', public.loadq_departure_receipt(p_entry));
end $function$;

create or replace function public.loadq_list_depart(p_entry uuid, p_seats integer default null::integer)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_vehicle uuid;
        v_status text; v_name text; v_seats int; v_locked int; v_cap int; v_next jsonb;
        v_unmarked json;
begin
  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, qe.vehicle_id,
         qe.status, d.full_name, coalesce(p_seats, qe.seats_boarded, 0),
         coalesce(qe.seats_locked,0), greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)
    into v_zone, v_dest, v_pos, v_driver, v_vehicle, v_status, v_name, v_seats, v_locked, v_cap
  from public.queue_entries qe
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;

  -- 2026-12-06: an unpaid seat may leave once its payment method is chosen (the driver collects on
  -- the way). Only a seat with no method at all stops the car.
  v_unmarked := public.loadq_entry_unmarked_seats(p_entry);
  if json_array_length(v_unmarked) > 0 then
    return jsonb_build_object('ok', false, 'error', 'unmarked_seats',
      'seats', v_unmarked,
      'detail', 'Choisissez Interac ou Comptant pour ces places, ou libérez-les. / Pick Interac or Cash for these seats, or release them.');
  end if;

  if p_seats is not null and p_seats < v_locked then
    return jsonb_build_object('ok',false,'error','below_reserved','reserved',v_locked); end if;
  if p_seats is not null and v_cap > 0 and p_seats > v_cap then
    return jsonb_build_object('ok',false,'error','over_capacity','capacity',v_cap); end if;

  if p_seats is not null then
    perform public.loadq_list_seats(p_entry, p_seats);
  end if;

  perform public.loadq_admin_depart(p_entry, v_seats);
  perform public.loadq_sync_loader(v_zone, v_dest, true);
  perform public.loadq_close_departure(p_entry);
  perform public.loadq_log(v_zone, v_dest, 'depart', v_driver, null, v_pos, null, v_seats, false, null);

  select jsonb_build_object('position', qe.position, 'name', d.full_name)
    into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'seats',v_seats,'reserved',v_locked,
    'owing', public.loadq_entry_unpaid_seats(p_entry),
    'now_loading',v_next,
    'receipt', public.loadq_departure_receipt(p_entry),
    'undo', jsonb_build_object('zone',v_zone,'dest',v_dest,'position',v_pos,
      'driver_id',v_driver,'vehicle_id',v_vehicle,'was_status',v_status,'seats',v_seats));
end $function$;

-- 4. Paid by the driver: they collected it on the way (cash or Interac to them).
--    The seat's driver, a writer or an admin may record it. Their payout keeps less (they hold it).
--    No LoadQ fee on a seat the driver collects, cash or Interac (Thomas, 2026-12-06: "take out fee for now").
create or replace function public.loadq_seat_driver_collected(p_seat uuid, p_method text default 'cash')
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,'')));
begin
  select * into s from loadq_seats where id = p_seat for update;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (s.driver_id = auth.uid() or public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_m not in ('cash','interac') then return json_build_object('ok', false, 'error', 'bad_method'); end if;
  if s.status = 'released' then return json_build_object('ok', false, 'error', 'released'); end if;
  if s.status = 'paid' then return json_build_object('ok', true, 'already', true); end if;
  update loadq_seats set status = 'paid', method = v_m, paid_at = now(), paid_to_driver = true, fee_cents = 0,
         collected_by = coalesce(s.driver_id, auth.uid()), updated_at = now()
   where id = p_seat;
  perform public.loadq_log(s.zone_id, s.destination, 'seat_paid', s.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m || ' au chauffeur', (s.fare_cents / 100.0)::numeric(10,2)::text || ' $',
                     coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true);
end $$;
revoke all on function public.loadq_seat_driver_collected(uuid, text) from public, anon;
grant execute on function public.loadq_seat_driver_collected(uuid, text) to authenticated;

-- 5. Back to "not paid" (a mistake, or the money never came). Writers/admins only; card and
--    credit payments are refunds, not a tap.
create or replace function public.loadq_seat_mark_unpaid(p_seat uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_driver boolean := lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true';
begin
  select * into s from loadq_seats where id = p_seat for update;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_can_write_list(s.zone_id) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if s.status <> 'paid' then return json_build_object('ok', true, 'already', true); end if;
  if s.method in ('card','credit') then return json_build_object('ok', false, 'error', 'use_refund'); end if;
  if exists (select 1 from loadq_payouts p where coalesce(p.entry_ref, p.entry_id) = s.entry_ref and (p.status <> 'due' or p.sent_at is not null)) then
    return json_build_object('ok', false, 'error', 'payout_sent'); end if;
  update loadq_seats set status = 'awaiting', method = null, paid_at = null, collected_by = null,
         paid_to_driver = (s.pay_intent = 'interac' and v_driver),
         -- the fee comes back unless it is an Interac-to-the-driver seat (no fee by design)
         fee_cents = case when s.pay_intent = 'interac' and v_driver then 0 else public.loadq_seat_fee_cents() end,
         updated_at = now()
   where id = p_seat;
  delete from loadq_seat_trips where seat_id = p_seat;   -- re-recorded when it is paid again
  perform public.loadq_log(s.zone_id, s.destination, 'seat_unpaid', s.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true);
end $$;
revoke all on function public.loadq_seat_mark_unpaid(uuid) from public, anon;
grant execute on function public.loadq_seat_mark_unpaid(uuid) to authenticated;

-- 6. Moves: also after departure, to a car still on the line or one that left in the last 18 h.
create or replace function public.loadq_seat_move_targets(p_seat uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_need int; src public.queue_entries;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null or s.entry_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into src from public.queue_entries where id = s.entry_id;
  v_need := coalesce(array_length(public.loadq__seat_group(p_seat), 1), 1);
  return json_build_object('ok', true, 'need', v_need, 'cars', coalesce((
    select json_agg(x order by x.departed, x.position) from (
      select q.id as entry_id, q.position, q.status, d.full_name as driver,
             concat_ws(' ', v.make, v.model) as car, v.color, v.plate,
             (q.status = 'ended') as departed,
             greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0)
               - (select count(*) from public.loadq_seats x where x.entry_id = q.id and x.status <> 'released') as free
        from public.queue_entries q
        join public.drivers d on d.id = q.driver_id
        left join public.vehicles v on v.id = q.vehicle_id
       where q.zone_id = src.zone_id
         and coalesce(q.destination_region,'') = coalesce(src.destination_region,'')
         and q.id <> s.entry_id
         and (q.status in ('waiting','loading')
              or (q.status = 'ended' and q.end_reason = 'departed'
                  and exists (select 1 from public.loadq_payouts p where p.entry_ref = q.id
                                and p.departed_at > now() - interval '18 hours')))) x
     where x.free >= v_need), '[]'::json));
end $$;

create or replace function public.loadq_seat_move(p_seat uuid, p_to_entry uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; src public.queue_entries; dst public.queue_entries; ids uuid[]; v_cap int; v_free int[];
  v_old_driver text; v_new_nos int[]; i int; v_key text; v_ph text; v_body text; v_sms boolean := false; v_dst_gone boolean;
begin
  select * into s from public.loadq_seats where id = p_seat for update;
  if s.id is null or s.entry_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  select * into src from public.queue_entries where id = s.entry_id;
  select * into dst from public.queue_entries where id = p_to_entry;
  if dst.id is null then return json_build_object('ok', false, 'error', 'target_not_found'); end if;
  if not (public.loadq_seat_may_manage(src.id) and public.loadq_seat_may_manage(dst.id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if dst.id = src.id then return json_build_object('ok', false, 'error', 'same_car'); end if;
  if dst.zone_id <> src.zone_id or coalesce(dst.destination_region,'') <> coalesce(src.destination_region,'') then
    return json_build_object('ok', false, 'error', 'other_line'); end if;
  v_dst_gone := dst.status = 'ended';
  if not (dst.status in ('waiting','loading') or (dst.status = 'ended' and dst.end_reason = 'departed'
          and exists (select 1 from public.loadq_payouts p where p.entry_ref = dst.id))) then
    return json_build_object('ok', false, 'error', 'target_not_on_line'); end if;
  -- a paid-out car's money is settled: nothing moves in or out of it
  if exists (select 1 from public.loadq_payouts p where p.entry_ref in (src.id, dst.id) and (p.status <> 'due' or p.sent_at is not null)) then
    return json_build_object('ok', false, 'error', 'payout_sent'); end if;

  ids := public.loadq__seat_group(p_seat);
  select greatest(coalesce(public.loadq_cap_seats(v.seats, dst.seat_cap), 0) - 1, 0) into v_cap
    from public.vehicles v where v.id = dst.vehicle_id;
  select array_agg(g order by g) into v_free from generate_series(1, coalesce(v_cap, 0)) g
   where not exists (select 1 from public.loadq_seats x where x.entry_id = dst.id and x.seat_no = g and x.status <> 'released');
  if coalesce(array_length(v_free, 1), 0) < array_length(ids, 1) then
    return json_build_object('ok', false, 'error', 'not_enough_seats', 'free', coalesce(array_length(v_free, 1), 0)); end if;

  select full_name into v_old_driver from public.drivers where id = src.driver_id;
  v_new_nos := v_free[1:array_length(ids, 1)];
  for i in 1..array_length(ids, 1) loop
    update public.loadq_seats set entry_id = dst.id, entry_ref = dst.id, driver_id = dst.driver_id, vehicle_id = dst.vehicle_id,
           seat_no = v_new_nos[i], updated_at = now()
     where id = ids[i];
  end loop;
  perform public.loadq_seat_sync_entry(src.id);
  perform public.loadq_seat_sync_entry(dst.id);
  perform public.loadq_log(src.zone_id, src.destination_region, 'seat_move', dst.driver_id, src.driver_id, null, null,
    array_length(ids, 1), false, coalesce(s.passenger_name, 'client') || ' · de ' || coalesce(v_old_driver, '?') || ' · ' || coalesce(s.group_ref, s.reference));

  -- The customer is texted only when they are being sent to a car still on the line; correcting
  -- which car they actually rode after the fact texts nobody.
  if not v_dst_gone and lower(coalesce(public.loadq_setting('seat_move_sms'), 'false')) = 'true' then
    v_ph := nullif(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), '');
    v_body := public.loadq_seat_move_text(p_seat);
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
    if v_ph is not null and v_body is not null and v_key is not null then
      perform net.http_post(
        url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
        body := jsonb_build_object('to', s.passenger_phone, 'kind', 'seat_move', 'reference', coalesce(s.group_ref, s.reference), 'body', v_body),
        timeout_milliseconds := 30000);
      v_sms := true;
    end if;
  end if;
  return json_build_object('ok', true, 'moved', array_length(ids, 1), 'seat_nos', to_json(v_new_nos), 'texted', v_sms,
    'to_driver', (select full_name from public.drivers where id = dst.driver_id));
end $$;

-- 7. The lists.
create or replace function public.loadq__run_seats(p_entry_ref uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object(
           'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name, 'phone', s.passenger_phone,
           'kind', s.kind, 'recipient_name', s.recipient_name, 'status', s.status, 'method', s.method,
           'pay_intent', s.pay_intent, 'to_driver', s.paid_to_driver, 'fare_cents', s.fare_cents,
           'reference', coalesce(s.group_ref, s.reference), 'paid_at', s.paid_at) order by s.seat_no), '[]'::json)
    from loadq_seats s where s.entry_ref = p_entry_ref and s.status <> 'released'
$$;
revoke all on function public.loadq__run_seats(uuid) from public, anon, authenticated;

-- Sheet: today's departures on this line (Toronto day), each with its clients.
create or replace function public.loadq_sheet_departures(p_zone text, p_dest text)
returns json language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.loadq_can_write_list(p_zone) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  return json_build_object('ok', true, 'runs', coalesce((
    select json_agg(r order by r.departed_at desc) from (
      select coalesce(p.entry_ref, p.entry_id) as entry_ref, p.driver_id, p.driver_name as driver, p.driver_phone,
             p.vehicle_desc as car, p.plate, p.departed_at, p.gross_cents, p.fee_cents, p.net_cents,
             p.driver_collected_cents, p.status, p.sent_at,
             exists (select 1 from queue_entries q where q.id = coalesce(p.entry_ref, p.entry_id)) as editable,
             public.loadq__run_seats(coalesce(p.entry_ref, p.entry_id)) as seats
        from loadq_payouts p
       where p.zone_id = p_zone and coalesce(p.destination,'') = coalesce(p_dest,'')
         and p.departed_at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')) r), '[]'::json));
end $$;
revoke all on function public.loadq_sheet_departures(text, text) from public, anon;
grant execute on function public.loadq_sheet_departures(text, text) to authenticated;

-- Driver app: my runs (My Loading = last 18 h; Departure history = p_days), each with its clients and
-- how each paid. Kept forever: seats and payouts survive the midnight purge (20261202060000).
-- An admin may ask for everyone's (p_all), which is what their history screen shows.
drop function if exists public.loadq_my_runs();
create or replace function public.loadq_my_runs(p_days int default null, p_all boolean default false)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(r order by r.departed_at desc), '[]'::json) from (
    select coalesce(p.entry_ref, p.entry_id) as entry_ref, p.driver_id, p.driver_name, p.zone_id, p.destination, p.departed_at,
           p.gross_cents, p.fee_cents, p.net_cents, p.driver_collected_cents,
           public.loadq__run_seats(coalesce(p.entry_ref, p.entry_id)) as seats
      from loadq_payouts p
     where (p.driver_id = auth.uid()
            or (p_all and exists (select 1 from drivers d where d.id = auth.uid() and d.is_admin)))
       and p.departed_at > now() - case when p_days is null then interval '18 hours'
                                        else make_interval(days => least(greatest(p_days, 1), 60)) end
     order by p.departed_at desc
     limit 300) r
$$;
revoke all on function public.loadq_my_runs(int, boolean) from public, anon;
grant execute on function public.loadq_my_runs(int, boolean) to authenticated;
