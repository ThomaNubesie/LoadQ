-- PTC licence (City of Ottawa guide, "Private Transportation Companies are prohibited to permit PTC Drivers from accepting
-- cash as payment"). Thomas, 2026-12-20: "stop cash now". From the moment in loadq_settings.cash_disabled_from no seat can
-- be set to cash or paid cash, and no parcel can be booked cash. Seats registered as cash BEFORE that moment (legacy) still
-- close normally (writer « Comptant », driver collected, the midnight run). Cash refunds of legacy cash payments stay allowed.
insert into public.loadq_settings (key, value) values ('cash_disabled_from', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
on conflict (key) do update set value = excluded.value;

create or replace function public.loadq__cash_off() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select nullif(public.loadq_setting('cash_disabled_from'), '') is not null
     and now() >= nullif(public.loadq_setting('cash_disabled_from'), '')::timestamptz
$$;
-- cash for this seat is refused unless it was registered as cash before cash was switched off
create or replace function public.loadq__cash_blocked(p_seat uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.loadq__cash_off() and not exists (
    select 1 from public.loadq_seats s where s.id = p_seat and s.pay_intent = 'cash'
       and s.created_at < nullif(public.loadq_setting('cash_disabled_from'), '')::timestamptz)
$$;
revoke all on function public.loadq__cash_off() from public, anon;
revoke all on function public.loadq__cash_blocked(uuid) from public, anon;
grant execute on function public.loadq__cash_off() to authenticated;

CREATE OR REPLACE FUNCTION public.loadq_seat_set_intent(p_ids uuid[], p_intent text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_driver boolean := lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true'; n int;
begin
  if p_intent not in ('interac','cash') then return json_build_object('ok', false, 'error', 'bad_intent'); end if;
  if p_intent = 'cash' and public.loadq__cash_off() then return json_build_object('ok', false, 'error', 'cash_not_allowed'); end if;
  if exists (select 1 from public.loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  update public.loadq_seats
     set pay_intent = p_intent,
         paid_to_driver = v_driver,
         fee_cents = case when v_driver then 0 else fee_cents end,
         updated_at = now()
   where id = any(p_ids) and status = 'awaiting';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n, 'to_driver', v_driver);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_mark_paid(p_seat uuid, p_method text DEFAULT 'interac'::text, p_reference text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,'')));
begin
  select * into s from loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_m not in ('card','interac','cash') then
    return json_build_object('ok', false, 'error', 'bad_method'); end if;
  -- Cash is taken by a list writer at the lot, never by the driver.
  if v_m = 'cash' and not public.loadq_can_write_list(null) then
    return json_build_object('ok', false, 'error', 'cash_writer_only'); end if;
  if v_m = 'cash' and public.loadq__cash_blocked(p_seat) then
    return json_build_object('ok', false, 'error', 'cash_not_allowed'); end if;
  if s.status = 'paid' then
    return json_build_object('ok', true, 'already', true); end if;

  update loadq_seats
     set status = 'paid', method = v_m, paid_at = now(),
         reference = coalesce(nullif(btrim(coalesce(p_reference,'')),''), reference),
         collected_by = case when v_m = 'cash' then auth.uid() else collected_by end,
         updated_at = now()
   where id = p_seat;
  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_paid', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m, (s.fare_cents / 100.0)::numeric(10,2)::text || ' $',
                     coalesce(nullif(btrim(coalesce(p_reference,'')),''), s.reference)))
     from public.queue_entries qe where qe.id = s.entry_id;
  return json_build_object('ok', true, 'seat_no', s.seat_no);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_driver_collected(p_seat uuid, p_method text DEFAULT 'cash'::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,'')));
begin
  select * into s from loadq_seats where id = p_seat for update;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (s.driver_id = auth.uid() or public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_m not in ('cash','interac') then return json_build_object('ok', false, 'error', 'bad_method'); end if;
  if v_m = 'cash' and public.loadq__cash_blocked(p_seat) then return json_build_object('ok', false, 'error', 'cash_not_allowed'); end if;
  if s.status = 'released' then return json_build_object('ok', false, 'error', 'released'); end if;
  if s.status = 'paid' then return json_build_object('ok', true, 'already', true); end if;
  update loadq_seats set status = 'paid', method = v_m, paid_at = now(), paid_to_driver = true, fee_cents = 0,
         collected_by = coalesce(s.driver_id, auth.uid()), updated_at = now()
   where id = p_seat;
  perform public.loadq_log(s.zone_id, s.destination, 'seat_paid', s.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m || ' au chauffeur', (s.fare_cents / 100.0)::numeric(10,2)::text || ' $',
                     coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_parcel_book(p_from_zone text, p_to_zone text, p_to_address text, p_to_city text, p_recipient_name text, p_recipient_phone text, p_recipient_email text, p_size text, p_note text, p_payer text, p_pay_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); v_p jsonb; v_code text; v_id uuid; s record; tries int := 0; v_key text; v_body text;
begin
  if me is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if coalesce(btrim(p_recipient_name), '') = '' then return jsonb_build_object('ok', false, 'error', 'recipient_name'); end if;
  if length(regexp_replace(coalesce(p_recipient_phone, ''), '\D', '', 'g')) < 10 then return jsonb_build_object('ok', false, 'error', 'recipient_phone'); end if;
  if coalesce(btrim(p_recipient_email), '') <> '' and p_recipient_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'recipient_email'); end if;
  if p_payer not in ('sender','recipient','split') then return jsonb_build_object('ok', false, 'error', 'payer'); end if;
  if p_pay_method not in ('interac','cash') then return jsonb_build_object('ok', false, 'error', 'pay_method'); end if;
  if p_pay_method = 'cash' and public.loadq__cash_off() then return jsonb_build_object('ok', false, 'error', 'cash_not_allowed'); end if;
  if p_to_zone is null and coalesce(btrim(p_to_address), '') = '' then return jsonb_build_object('ok', false, 'error', 'destination'); end if;
  if (select count(*) from loadq_parcel_bookings where passenger_id = me and status = 'booked') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many_open'); end if;

  v_p := public.loadq_parcel_price(p_from_zone, p_to_zone, case when p_to_zone is null then p_to_city end, p_size);
  if not (v_p->>'ok')::boolean then return v_p; end if;

  select full_name, phone, email into s from passengers where id = me;
  loop
    tries := tries + 1;
    v_code := 'P-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from loadq_parcel_bookings where code = v_code and status = 'booked');
    if tries > 30 then return jsonb_build_object('ok', false, 'error', 'no_code'); end if;
  end loop;

  insert into loadq_parcel_bookings (code, passenger_id, sender_name, sender_phone, sender_email, from_zone_id, to_zone_id,
      to_address, to_city, recipient_name, recipient_phone, recipient_email, size, note, payer, pay_method, price_cents, price_source)
  values (v_code, me, s.full_name, s.phone, s.email, p_from_zone, p_to_zone,
      case when p_to_zone is null then btrim(p_to_address) end, case when p_to_zone is null then lower(btrim(p_to_city)) end,
      btrim(p_recipient_name), btrim(p_recipient_phone), nullif(btrim(coalesce(p_recipient_email, '')), ''),
      p_size, nullif(btrim(coalesce(p_note, '')), ''), p_payer, p_pay_method, (v_p->>'price_cents')::int, v_p->>'source')
  returning id into v_id;

  -- Same alert as a door-to-door reservation, to Thomas only, with everything the client filled in.
  begin
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
    v_body := 'LoadQ — Nouveau colis réservé / New parcel booking'
      || E'\nCode : ' || v_code
      || E'\nExpéditeur : ' || coalesce(s.full_name, '?') || coalesce(' · ' || s.phone, '') || coalesce(' · ' || nullif(s.email, ''), '')
      || E'\nDépôt : ' || coalesce((select name from zones where id = p_from_zone), p_from_zone)
      || E'\nLivraison : ' || coalesce((select name from zones where id = p_to_zone), btrim(p_to_address))
      || E'\nDestinataire : ' || btrim(p_recipient_name) || ' · ' || btrim(p_recipient_phone) || coalesce(' · ' || nullif(btrim(coalesce(p_recipient_email, '')), ''), '')
      || E'\nTaille : ' || case p_size when 'envelope' then 'enveloppe' when 'box' then 'boîte' else 'grand' end
      || E'\nPrix : ' || to_char((v_p->>'price_cents')::int / 100.0, 'FM999990.00') || ' $ (' || case v_p->>'source' when 'kolis' then 'tarif Kolis, adresse' else 'lot à lot' end || ')'
      || E'\nQui paie : ' || case p_payer when 'sender' then 'expéditeur' when 'recipient' then 'destinataire' else 'partagé' end
      || ' · ' || case p_pay_method when 'interac' then 'Interac' else 'comptant' end
      || coalesce(E'\nNote : ' || nullif(btrim(coalesce(p_note, '')), ''), '')
      || E'\n- Concord Express Co Inc.';
    perform net.http_post(url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_key),
      body := jsonb_build_object('to', '+16138622639', 'body', v_body));
  exception when others then null;
  end;

  return jsonb_build_object('ok', true, 'id', v_id, 'code', v_code, 'price_cents', (v_p->>'price_cents')::int, 'source', v_p->>'source');
end $function$;

