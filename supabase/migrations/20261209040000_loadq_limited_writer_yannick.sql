-- Yannick Kid's access limited (Thomas, 2026-12-09: "yannick should have limited access to critical data, customer, pay
-- etc." → remove client data, money/payments, driver private data, special powers). He keeps writing the line
-- (add, move, swap, absent, parti, + temps) and his own car's seats as its driver.
-- New: loadq_list_writer.limited — a "limited writer". Enforced in the database, not only on screen.

alter table public.loadq_list_writer add column if not exists limited boolean not null default false;
update public.loadq_list_writer set limited = true where driver_id = '9d6706d3-601e-4f9c-99c9-7d27e510bb4f';

create or replace function public.loadq_is_limited_writer()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null
     and not coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false)
     and not public.loadq_sheet_is_lead()
     and exists (select 1 from public.loadq_list_writer w where w.driver_id = auth.uid() and w.limited)
$$;
revoke all on function public.loadq_is_limited_writer() from public, anon;
grant execute on function public.loadq_is_limited_writer() to authenticated;

-- Special powers: move code, urgence granting, raffle admin.
delete from public.loadq_code_viewer where driver_id = '9d6706d3-601e-4f9c-99c9-7d27e510bb4f';
delete from public.loadq_urgence_granter where driver_id = '9d6706d3-601e-4f9c-99c9-7d27e510bb4f';
update public.loadq_raffle_config set raffle_admin_ids = array_remove(raffle_admin_ids, '9d6706d3-601e-4f9c-99c9-7d27e510bb4f'::uuid)
 where '9d6706d3-601e-4f9c-99c9-7d27e510bb4f'::uuid = any(raffle_admin_ids);


-- seats, client card, payments: limited writers out (his own car stays: driver branch)
CREATE OR REPLACE FUNCTION public.loadq_seat_may_manage(p_entry uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from drivers d where d.id = auth.uid() and d.is_admin)
      or exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid() and not w.limited)
      or exists (select 1 from queue_entries q where q.id = p_entry and q.driver_id = auth.uid())
$function$;

-- a limited writer's « Parti » still records the departure and its payout
CREATE OR REPLACE FUNCTION public.loadq_close_departure(p_entry uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; q record;
        v_seats int; v_gross int; v_fee int; v_tax int; v_region text; v_label text;
        v_trip int; v_trip_itc int; v_card int; v_card_seats int; v_card_fare int;
        v_km int; v_mins int;
begin
  if not (public.loadq_seat_may_manage(p_entry) or public.loadq_can_write_list(null)) then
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

CREATE OR REPLACE FUNCTION public.loadq_sheet_seats(p_zone text, p_dest text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_can_write_list(p_zone)
    then json_build_object('ok', false, 'error', 'not_a_list_writer')
    when public.loadq_is_limited_writer() then json_build_object('ok', true, 'fee_cents', 0, 'cars', '[]'::json)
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

-- driver profile for a limited writer: no phone, email, documents
CREATE OR REPLACE FUNCTION public.loadq_sheet_driver_get(p_driver uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.drivers;
begin
  if not public.loadq_can_write_list(null) then
    return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object(
    'ok', true,
    'level', case when public.loadq_sheet_is_lead() then 'full' when public.loadq_is_limited_writer() then 'limited' else 'basic' end,
    'driver', jsonb_build_object(
      'id', d.id, 'full_name', d.full_name, 'previous_name', d.previous_name,
      'phone', case when public.loadq_is_limited_writer() then null else d.phone end,
      'email', case when public.loadq_is_limited_writer() then null else d.email end, 'avatar_url', d.avatar_url,
      'verified', coalesce(d.verified, false), 'blocked', coalesce(d.blocked, false),
      'rating_avg', d.rating_avg, 'rating_count', d.rating_count,
      'service_city', d.service_city, 'created_at', d.created_at),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'make', v.make, 'model', v.model, 'year', v.year, 'color', v.color,
        'plate', v.plate, 'seats', v.seats, 'is_active', v.is_active) order by v.is_active desc, v.created_at desc)
      from public.vehicles v where v.driver_id = d.id), '[]'::jsonb),
    -- every required document and where it stands, so missing ones can be photographed here
    'docs', coalesce((select jsonb_agg(jsonb_build_object(
        'doc_type', k.doc_type, 'label', k.label_fr, 'required', k.required,
        'status', coalesce(x.status, 'missing'), 'expires_on', x.expires_on,
        'expired', x.expires_on is not null and x.expires_on < current_date,
        'submitted_at', x.submitted_at, 'notes', x.review_notes) order by k.sort)
      from public.loadq_doc_kinds k
      left join public.loadq_driver_documents x on x.driver_id = d.id and x.doc_type = k.doc_type
      where not public.loadq_is_limited_writer()), '[]'::jsonb)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_driver_update(p_driver uuid, p_vehicle uuid, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  lead boolean := public.loadq_sheet_is_lead();
  d public.drivers; vb jsonb := p_body -> 'vehicle';
  v_phone text; v_name text; v_email text; v_year int; v_seats int;
begin
  if public.loadq_is_limited_writer() then return jsonb_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then
    return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if not lead and (p_body ? 'full_name' or p_body ? 'email' or p_body ? 'verified' or p_body ? 'blocked') then
    return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;

  if p_body ? 'phone' then
    v_phone := nullif(trim(p_body ->> 'phone'), '');
    if v_phone is not null and length(regexp_replace(v_phone, '\D', '', 'g')) < 10 then
      return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
    update public.drivers set phone = v_phone where id = p_driver;
  end if;

  if lead then
    if p_body ? 'full_name' then
      v_name := nullif(trim(p_body ->> 'full_name'), '');
      if v_name is null then return jsonb_build_object('ok', false, 'error', 'name_required'); end if;
      if v_name is distinct from d.full_name then
        update public.drivers set previous_name = d.full_name, full_name = v_name, name_corrected_at = now()
         where id = p_driver;
      end if;
    end if;
    if p_body ? 'email' then
      v_email := nullif(lower(trim(p_body ->> 'email')), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        return jsonb_build_object('ok', false, 'error', 'invalid_email'); end if;
      update public.drivers set email = v_email where id = p_driver;
    end if;
    if p_body ? 'verified' then
      update public.drivers set verified = (p_body ->> 'verified')::boolean where id = p_driver; end if;
    if p_body ? 'blocked' then
      update public.drivers set blocked = (p_body ->> 'blocked')::boolean,
             blocked_at = case when (p_body ->> 'blocked')::boolean then now() else null end
       where id = p_driver;
    end if;
  end if;

  if vb is not null and jsonb_typeof(vb) = 'object' then
    if p_vehicle is null or not exists (select 1 from public.vehicles where id = p_vehicle and driver_id = p_driver) then
      return jsonb_build_object('ok', false, 'error', 'vehicle_not_found'); end if;
    v_year  := nullif(vb ->> 'year', '')::int;
    v_seats := nullif(vb ->> 'seats', '')::int;
    if v_year is not null and (v_year < 1980 or v_year > 2100) then
      return jsonb_build_object('ok', false, 'error', 'bad_year'); end if;
    if v_seats is not null and (v_seats < 1 or v_seats > 14) then
      return jsonb_build_object('ok', false, 'error', 'bad_seats'); end if;
    update public.vehicles set
      make  = case when vb ? 'make'  then nullif(trim(vb ->> 'make'), '')  else make  end,
      model = case when vb ? 'model' then nullif(trim(vb ->> 'model'), '') else model end,
      color = case when vb ? 'color' then nullif(trim(vb ->> 'color'), '') else color end,
      plate = case when vb ? 'plate' then nullif(upper(trim(vb ->> 'plate')), '') else plate end,
      year  = case when vb ? 'year'  then v_year  else year  end,
      seats = case when vb ? 'seats' then coalesce(v_seats, seats) else seats end
    where id = p_vehicle;
  end if;

  perform public.loadq_log(null, null, 'profile_edit', p_driver, null, null, null, null, false,
    (select string_agg(k, ', ' order by k) from jsonb_object_keys(p_body) k));
  return jsonb_build_object('ok', true, 'level', case when lead then 'full' else 'basic' end);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_writer_cash(p_writer uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare w uuid := coalesce(p_writer, auth.uid()); today date := (now() at time zone 'America/Toronto')::date;
begin
  if public.loadq_is_limited_writer() then return jsonb_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'sign_in'); end if;
  if w <> auth.uid() and not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  return jsonb_build_object('ok', true,
    'today_cents', coalesce((select sum(fare_cents) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today), 0)
                 - coalesce((select sum(amount_cents) from public.loadq_customer_ledger where created_by = w and kind = 'refund' and method = 'cash'
                              and (created_at at time zone 'America/Toronto')::date = today), 0),
    'today_count', (select count(*) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today),
    'refunded_cash_today_cents', coalesce((select sum(amount_cents) from public.loadq_customer_ledger where created_by = w and kind = 'refund'
                              and method = 'cash' and (created_at at time zone 'America/Toronto')::date = today), 0),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'cents', c, 'count', n) order by d desc)
                        from (select (paid_at at time zone 'America/Toronto')::date d, sum(fare_cents) c, count(*) n
                                from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                                 and paid_at > now() - interval '30 days' group by 1) x), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_vehicle_use(p_driver uuid, p_vehicle uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e record;
begin
  if public.loadq_is_limited_writer() then return jsonb_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if not exists (select 1 from public.vehicles where id = p_vehicle and driver_id = p_driver) then
    return jsonb_build_object('ok', false, 'error', 'vehicle_not_found'); end if;
  update public.vehicles set is_active = true where id = p_vehicle;
  insert into public.loadq_driver_default_vehicle (driver_id, vehicle_id) values (p_driver, p_vehicle)
  on conflict (driver_id) do update set vehicle_id = excluded.vehicle_id;
  -- the car on their current place in line, unless seats are already sold in it
  select qe.* into e from public.queue_entries qe where qe.driver_id = p_driver and qe.status in ('waiting','loading','standby','paused') limit 1;
  if e.id is not null then
    if coalesce(e.seats_boarded, 0) > 0 or exists (select 1 from public.loadq_seats s where s.entry_id = e.id and s.status <> 'released') then
      return jsonb_build_object('ok', true, 'on_line', false, 'reason', 'seats_sold');
    end if;
    update public.queue_entries set vehicle_id = p_vehicle where id = e.id;
    perform public.loadq_log(e.zone_id, e.destination_region, 'vehicle_change', p_driver, null, e.position, null, null, false,
      (select concat_ws(' ', make, model, plate) from public.vehicles where id = p_vehicle));
    return jsonb_build_object('ok', true, 'on_line', true);
  end if;
  return jsonb_build_object('ok', true, 'on_line', false);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_vehicle_add(p_driver uuid, p_make text, p_model text, p_color text, p_plate text, p_seats integer, p_use_now boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_plate text; v_name text; v_type text; r jsonb;
begin
  if public.loadq_is_limited_writer() then return jsonb_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select full_name into v_name from public.drivers where id = p_driver;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if nullif(btrim(coalesce(p_make, '')), '') is null then return jsonb_build_object('ok', false, 'error', 'make_required'); end if;
  if coalesce(p_seats, 0) < 2 or p_seats > 15 then return jsonb_build_object('ok', false, 'error', 'bad_seats'); end if;
  v_plate := coalesce(nullif(upper(btrim(coalesce(p_plate, ''))), ''),
                      upper(regexp_replace(split_part(v_name, ' ', 1), '[^A-Za-z]', '', 'g')) || '-TEMP');
  v_type := case when p_seats >= 10 then 'minibus' when p_seats >= 7 then 'van' when p_seats <= 5 then 'sedan' else 'suv' end;
  insert into public.vehicles (driver_id, type, make, model, color, plate, seats, is_active)
  values (p_driver, v_type, upper(btrim(p_make)), coalesce(nullif(btrim(coalesce(p_model, '')), ''), '(non précisé)'),
          nullif(btrim(coalesce(p_color, '')), ''), v_plate, p_seats, true)
  returning id into v_id;
  perform public.loadq_log(null, null, 'vehicle_add', p_driver, null, null, null, p_seats, false, concat_ws(' ', p_make, p_model, v_plate));
  if p_use_now then r := public.loadq_sheet_vehicle_use(p_driver, v_id); end if;
  return jsonb_build_object('ok', true, 'vehicle_id', v_id, 'plate', v_plate, 'use', r);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_driver_interac(p_driver uuid, p_pref text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_save boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.drivers; v_email text; v_phone text;
begin
  if public.loadq_is_limited_writer() then return jsonb_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_save then
    if coalesce(p_pref, '') not in ('email','phone','both') then return jsonb_build_object('ok', false, 'error', 'bad_pref'); end if;
    v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');
    v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
    if p_pref in ('email','both') and (v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      return jsonb_build_object('ok', false, 'error', 'email_required'); end if;
    if p_pref in ('phone','both') and (v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 10) then
      return jsonb_build_object('ok', false, 'error', 'phone_required'); end if;
    update public.drivers set interac_pref = p_pref,
           interac_email = coalesce(v_email, interac_email), interac_phone = coalesce(v_phone, interac_phone)
     where id = p_driver;
    perform public.loadq_log(null, null, 'profile_edit', p_driver, null, null, null, null, false, 'Interac : ' || p_pref);
    select * into d from public.drivers where id = p_driver;
  end if;
  return jsonb_build_object('ok', true, 'pref', d.interac_pref, 'email', d.interac_email, 'phone', d.interac_phone,
    'account_email', d.email, 'account_phone', d.phone, 'to', public.loadq_driver_interac_to(p_driver),
    'mode_driver', lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true');
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_departures(p_zone text, p_dest text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.loadq_is_limited_writer() then return json_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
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
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_customer_search(p_q text, p_limit integer DEFAULT 8)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q text := lower(btrim(coalesce(p_q, ''))); qd text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if public.loadq_is_limited_writer() then return '[]'::json; end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return '[]'::json; end if;
  if length(q) < 2 then return '[]'::json; end if;
  return coalesce((
    select json_agg(x) from (
      select c.id, c.name, c.phone_digits as phone, c.email,
             (select count(*) from loadq_seats s where public.loadq__digits10(s.passenger_phone) = c.phone_digits and s.status <> 'released') as trips,
             (select max(s.created_at) from loadq_seats s where public.loadq__digits10(s.passenger_phone) = c.phone_digits) as last_at
        from loadq_customers c
       where lower(c.name) like '%' || q || '%'
          or (length(qd) >= 3 and c.phone_digits like '%' || qd || '%')
          or lower(coalesce(c.email, '')) like q || '%'
       order by (lower(c.name) like q || '%') desc, c.updated_at desc
       limit least(greatest(coalesce(p_limit, 8), 1), 30)) x), '[]'::json);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_customer_save(p_id uuid, p_name text, p_phone text, p_email text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d text := public.loadq__digits10(p_phone); e text := nullif(lower(btrim(coalesce(p_email, ''))), ''); v_id uuid; other uuid;
begin
  if public.loadq_is_limited_writer() then return json_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then return json_build_object('ok', false, 'error', 'name_required'); end if;
  if d is null or d !~ '^\d{10}$' then return json_build_object('ok', false, 'error', 'bad_phone'); end if;
  if e is not null and e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return json_build_object('ok', false, 'error', 'invalid_email'); end if;
  select id into other from loadq_customers where phone_digits = d and (p_id is null or id <> p_id);
  if other is not null then return json_build_object('ok', false, 'error', 'phone_exists', 'id', other); end if;
  if p_id is null then
    insert into loadq_customers (phone_digits, name, email, notes, created_by,
                                 passenger_id)
    values (d, btrim(p_name), e, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid(),
            (select p.id from passengers p where public.loadq__digits10(p.phone) = d limit 1))
    returning id into v_id;
  else
    update loadq_customers set name = btrim(p_name), phone_digits = d, email = e, notes = nullif(btrim(coalesce(p_notes, '')), ''), updated_at = now()
     where id = p_id returning id into v_id;
    if v_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_customer_profile(p_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c loadq_customers;
begin
  if public.loadq_is_limited_writer() then return json_build_object('ok', false, 'error', 'restricted'); end if;   -- limited writer (2026-12-09)
  if not public.loadq_can_write_list(null) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into c from loadq_customers where id = p_id;
  if c.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  return json_build_object('ok', true,
    'customer', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone_digits, 'email', c.email, 'notes', c.notes,
                                  'created_at', c.created_at, 'has_app', c.passenger_id is not null,
                                  'created_by', (select full_name from drivers where id = c.created_by)),
    'credit_cents', coalesce(public.loadq_credit_balance(c.phone_digits), 0),
    'trips', coalesce((
      select json_agg(t order by t.at desc) from (
        select s.id as seat_id, s.created_at as at, s.seat_no, s.status, s.method, s.fare_cents, s.adjusted,
               coalesce(s.group_ref, s.reference) as reference, s.paid_to_driver as to_driver,
               (select full_name from drivers where id = coalesce(s.driver_id, (select q.driver_id from queue_entries q where q.id = s.entry_id))) as driver,
               coalesce((select name from zones where id = s.zone_id), s.zone_id) as zone, s.destination
          from loadq_seats s
         where public.loadq__digits10(s.passenger_phone) = c.phone_digits and coalesce(s.kind, 'passenger') = 'passenger'
           and s.status <> 'released'
         limit 100) t), '[]'::json),
    'money', coalesce((
      select json_agg(m order by m.created_at desc) from (
        select l.created_at, l.kind, l.amount_cents, l.method, l.reference, l.reason
          from loadq_customer_ledger l where l.phone_digits = c.phone_digits limit 100) m), '[]'::json));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_customer_for_seat(p_seat uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select c.id from loadq_seats s join loadq_customers c on c.phone_digits = public.loadq__digits10(s.passenger_phone)
   where s.id = p_seat and public.loadq_can_write_list(null) and not public.loadq_is_limited_writer()
$function$;

CREATE OR REPLACE FUNCTION public.loadq_list_writer_me()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'driver_id', auth.uid(),
    'name', (select d.full_name from public.drivers d where d.id = auth.uid()),
    'is_admin', coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false),
    'can_write', public.loadq_can_write_list(null),
    'limited', public.loadq_is_limited_writer(),
    'can_code', public.loadq_can_see_code(),
    'writers', coalesce((select jsonb_agg(jsonb_build_object('driver_id', w.driver_id, 'name', d.full_name)
                          order by d.full_name)
                         from public.loadq_list_writer w join public.drivers d on d.id = w.driver_id), '[]'::jsonb)
  );
$function$;
