-- Move a customer to another driver + customer details (Thomas, 2026-12-03: "customers movable
-- from one driver to another and if it happens they should be texted about the change. i should
-- be able to click on a customer and see their details. all admins should have this feature").
--   * Who: anyone who manages seats (admins + sheet writers — loadq_seat_may_manage on BOTH cars).
--   * What moves: the whole customer (all seats sharing the group reference), payment state and
--     references unchanged. Target: another car on the SAME line (zone + destination, so the same
--     fare), still waiting or loading, with enough free seats. Not once either car has departed.
--   * Text: built by loadq_seat_move_text(); sent only when loadq_settings 'seat_move_sms' = 'true'
--     (OFF until Thomas approves the wording). Passengers: to their phone. Packages: to the sender.

insert into public.loadq_settings (key, value)
select 'seat_move_sms', 'false' where not exists (select 1 from public.loadq_settings where key = 'seat_move_sms');

-- the customer's seats = same group reference, else the seat alone
create or replace function public.loadq__seat_group(p_seat uuid)
returns uuid[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(s2.id order by s2.seat_no), array[p_seat])
    from public.loadq_seats s join public.loadq_seats s2
      on s2.entry_id = s.entry_id and s2.status <> 'released'
     and (s2.id = s.id or (s.group_ref is not null and s2.group_ref = s.group_ref))
   where s.id = p_seat
$$;
revoke all on function public.loadq__seat_group(uuid) from public, anon, authenticated;

-- "Dolly Kilimba (Dodge Grand Caravan grise, plaque ABC123)" for texts
create or replace function public.loadq__car_fr(p_vehicle uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select btrim(concat_ws(' ', initcap(coalesce(v.make,'')), v.model,
      case lower(coalesce(v.color,'')) when 'gray' then 'grise' when 'grey' then 'grise' when 'black' then 'noire' when 'white' then 'blanche'
        when 'silver' then 'argent' when 'red' then 'rouge' when 'blue' then 'bleue' when 'navy' then 'bleu marine' when 'beige' then 'beige'
        when 'brown' then 'brune' when 'green' then 'verte' when 'gold' then 'dorée' when 'orange' then 'orange' when 'yellow' then 'jaune'
        when 'burgundy' then 'bordeaux' else null end)) || coalesce(', plaque ' || nullif(v.plate, ''), '')
  from public.vehicles v where v.id = p_vehicle
$$;
create or replace function public.loadq__car_en(p_vehicle uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select btrim(concat_ws(' ', case lower(coalesce(v.color,'')) when 'gray' then 'grey' else nullif(lower(coalesce(v.color,'')), '') end,
      initcap(coalesce(v.make,'')), v.model)) || coalesce(', plate ' || nullif(v.plate, ''), '')
  from public.vehicles v where v.id = p_vehicle
$$;
revoke all on function public.loadq__car_fr(uuid) from public, anon, authenticated;
revoke all on function public.loadq__car_en(uuid) from public, anon, authenticated;

create or replace function public.loadq_seat_move_text(p_seat uuid)
returns text language sql stable security definer set search_path to 'public' as $$
  select case when s.kind = 'parcel' then
      'Bonjour, changement de voiture pour votre colis pour ' || split_part(btrim(coalesce(s.recipient_name,'')), ' ', 1) ||
      ' (' || l.lot || ' -> ' || l.dest || ') : il part maintenant avec ' || l.drv || ' (' || coalesce(public.loadq__car_fr(s.vehicle_id), '') || ').' ||
      coalesce(' Chauffeur : ' || l.ph || '.', '') || ' Votre envoi et votre paiement restent valides. Réf. ' || l.ref || E'\n' ||
      'Hello, your package for ' || split_part(btrim(coalesce(s.recipient_name,'')), ' ', 1) || ' (' || l.lot || ' to ' || l.dest ||
      ') now travels with ' || l.drv || ' (' || coalesce(public.loadq__car_en(s.vehicle_id), '') || ').' ||
      coalesce(' Driver: ' || l.ph || '.', '') || ' Your shipment and payment stay valid. Ref. ' || l.ref || E'\n- Concord Express Co Inc.'
    else
      'Bonjour, changement de voiture pour votre trajet ' || l.lot || ' -> ' || l.dest || ' : vous partez maintenant avec ' || l.drv ||
      ' (' || coalesce(public.loadq__car_fr(s.vehicle_id), '') || '), ' || l.seats_fr || '.' ||
      coalesce(' Chauffeur : ' || l.ph || '.', '') || ' Votre réservation et votre paiement restent valides. Réf. ' || l.ref || E'\n' ||
      'Hello, change of car for your trip ' || l.lot || ' to ' || l.dest || ': you now travel with ' || l.drv ||
      ' (' || coalesce(public.loadq__car_en(s.vehicle_id), '') || '), ' || l.seats_en || '.' ||
      coalesce(' Driver: ' || l.ph || '.', '') || ' Your booking and payment stay valid. Ref. ' || l.ref || E'\n- Concord Express Co Inc.'
    end
  from public.loadq_seats s
  left join public.drivers d on d.id = s.driver_id
  left join public.zones z on z.id = s.zone_id
  cross join lateral (select
      coalesce(z.name, s.zone_id) || ' (' || initcap(split_part(coalesce(s.zone_id,''), '-', 1)) || ')' as lot,
      case s.destination when 'montreal' then 'Montréal' when 'ottawa' then 'Ottawa' when 'quebec' then 'Québec'
                         when 'gatineau' then 'Gatineau' else initcap(coalesce(s.destination, '')) end as dest,
      (select string_agg(case when w = upper(w) and w ~ '[A-Z]{2,}' then initcap(w) else w end, ' ')
         from regexp_split_to_table(btrim(coalesce(d.full_name, '')), '\s+') w) as drv,
      (select case when length(x) = 10 then substr(x,1,3)||' '||substr(x,4,3)||' '||substr(x,7) end
         from (select right(regexp_replace(coalesce(d.phone,''), '\D', '', 'g'), 10) x) y) as ph,
      coalesce(s.group_ref, s.reference) as ref,
      (select case when count(*) > 1 then 'places ' else 'place ' end || string_agg(g.seat_no::text, ', ' order by g.seat_no)
         from public.loadq_seats g where g.id = any(public.loadq__seat_group(s.id))) as seats_fr,
      (select case when count(*) > 1 then 'seats ' else 'seat ' end || string_agg(g.seat_no::text, ', ' order by g.seat_no)
         from public.loadq_seats g where g.id = any(public.loadq__seat_group(s.id))) as seats_en) l
  where s.id = p_seat
$$;
revoke all on function public.loadq_seat_move_text(uuid) from public, anon, authenticated;

-- cars a customer can be moved to
create or replace function public.loadq_seat_move_targets(p_seat uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_need int;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null or s.entry_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  v_need := coalesce(array_length(public.loadq__seat_group(p_seat), 1), 1);
  return json_build_object('ok', true, 'need', v_need, 'cars', coalesce((
    select json_agg(x order by x.position) from (
      select q.id as entry_id, q.position, q.status, d.full_name as driver,
             concat_ws(' ', v.make, v.model) as car, v.color, v.plate,
             greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0)
               - (select count(*) from public.loadq_seats x where x.entry_id = q.id and x.status <> 'released') as free
        from public.queue_entries q
        join public.drivers d on d.id = q.driver_id
        left join public.vehicles v on v.id = q.vehicle_id
       where q.zone_id = (select zone_id from public.queue_entries where id = s.entry_id)
         and coalesce(q.destination_region,'') = coalesce((select destination_region from public.queue_entries where id = s.entry_id),'')
         and q.status in ('waiting','loading') and q.id <> s.entry_id
         and not exists (select 1 from public.loadq_payouts p where p.entry_ref = q.id)) x
     where x.free >= v_need), '[]'::json));
end $$;
revoke all on function public.loadq_seat_move_targets(uuid) from public, anon;
grant execute on function public.loadq_seat_move_targets(uuid) to authenticated;

create or replace function public.loadq_seat_move(p_seat uuid, p_to_entry uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; src public.queue_entries; dst public.queue_entries; ids uuid[]; v_cap int; v_free int[];
  v_old_driver text; v_new_nos int[]; i int; v_key text; v_ph text; v_body text; v_sms boolean := false;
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
  if dst.status not in ('waiting','loading') then return json_build_object('ok', false, 'error', 'target_not_on_line'); end if;
  if src.status = 'ended' or exists (select 1 from public.loadq_payouts p where p.entry_ref in (src.id, dst.id)) then
    return json_build_object('ok', false, 'error', 'already_departed'); end if;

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

  -- the customer's text (only once approved)
  if lower(coalesce(public.loadq_setting('seat_move_sms'), 'false')) = 'true' then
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
revoke all on function public.loadq_seat_move(uuid, uuid) from public, anon;
grant execute on function public.loadq_seat_move(uuid, uuid) to authenticated;

-- the customer card: this booking + their history (by phone)
create or replace function public.loadq_seat_customer(p_seat uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_d text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(coalesce(s.entry_id, s.entry_ref)) and not public.loadq_sheet_is_lead() then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  v_d := nullif(right(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), 10), '');
  return json_build_object('ok', true,
    'seat', json_build_object('id', s.id, 'kind', s.kind, 'name', s.passenger_name, 'phone', s.passenger_phone, 'email', s.passenger_email,
      'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone, 'status', s.status, 'method', s.method,
      'fare_cents', s.fare_cents, 'reference', coalesce(s.group_ref, s.reference), 'channel', s.channel, 'created_at', s.created_at,
      'paid_at', s.paid_at, 'receipt_sent_at', s.receipt_sent_at, 'receipt_clicks', s.receipt_clicks, 'app_installed_at', s.app_installed_at,
      'seat_nos', (select json_agg(g.seat_no order by g.seat_no) from public.loadq_seats g where g.id = any(public.loadq__seat_group(s.id))),
      'created_by', (select full_name from public.drivers where id = s.created_by)),
    'history', case when v_d is null then '[]'::json else coalesce((
      select json_agg(h order by h.at desc) from (
        select coalesce(t.departed_at, t.paid_at) as at, coalesce(z.name, t.zone_id) as zone, t.destination, d.full_name as driver,
               t.fare_cents, t.method, t.reference
          from public.loadq_seat_trips t left join public.zones z on z.id = t.zone_id left join public.drivers d on d.id = t.driver_id
         where t.phone_digits = v_d and t.seat_id <> s.id
         limit 30) h), '[]'::json) end,
    'has_app', v_d is not null and exists (select 1 from public.passengers p where right(regexp_replace(coalesce(p.phone,''), '\D', '', 'g'), 10) = v_d));
end $$;
revoke all on function public.loadq_seat_customer(uuid) from public, anon;
grant execute on function public.loadq_seat_customer(uuid) to authenticated;
