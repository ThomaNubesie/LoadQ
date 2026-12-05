-- Interac to the driver, for the time being (Thomas, 2026-12-05):
--   "make sure interac [instructions] are only sent when interac is selected. for the time being i
--    want the interac to be in the driver's chosen format ... mark a driver preferring email or
--    phone number or both. when a driver is loading their selected preference is what is sent."
-- Decisions: payment chosen at registration (Interac sends the card, Comptant sends nothing);
-- no LoadQ fee on seats paid to the driver; the DRIVER confirms receipt in the app (or a writer
-- with "Interac reçu"); preference set in the tablet's driver profile.
-- Switch: loadq_settings 'interac_to_driver' (created OFF; turned on after Thomas approves the message). Off → LoadQ's Interac address.

alter table public.drivers add column if not exists interac_pref text check (interac_pref in ('email','phone','both'));
alter table public.loadq_seats add column if not exists pay_intent text check (pay_intent in ('interac','cash'));
alter table public.loadq_seats add column if not exists paid_to_driver boolean not null default false;
alter table public.loadq_payouts add column if not exists driver_collected_cents int not null default 0;

insert into public.loadq_settings (key, value)
select 'interac_to_driver', 'false' where not exists (select 1 from public.loadq_settings where key = 'interac_to_driver');

-- Where a passenger sends the Interac for this driver, per the driver's preference.
create or replace function public.loadq_driver_interac_to(p_driver uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'pref', coalesce(d.interac_pref, case when nullif(btrim(coalesce(d.interac_email,'')),'') is not null then 'email'
                                          when nullif(btrim(coalesce(d.interac_phone,'')),'') is not null then 'phone' end),
    'email', case when coalesce(d.interac_pref,'email') in ('email','both') then nullif(btrim(coalesce(d.interac_email,'')),'') end,
    'phone', case when coalesce(d.interac_pref,'phone') in ('phone','both')
                    or (d.interac_pref is null and nullif(btrim(coalesce(d.interac_email,'')),'') is null)
                  then nullif(regexp_replace(coalesce(d.interac_phone,''),'[^0-9+]','','g'),'') end)
  from public.drivers d where d.id = p_driver
$$;
revoke all on function public.loadq_driver_interac_to(uuid) from public, anon, authenticated;

-- The tablet: read / set a driver's Interac preference (writers + admins).
create or replace function public.loadq_sheet_driver_interac(p_driver uuid, p_pref text default null, p_email text default null,
  p_phone text default null, p_save boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d public.drivers; v_email text; v_phone text;
begin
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
end $$;
revoke all on function public.loadq_sheet_driver_interac(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.loadq_sheet_driver_interac(uuid, text, text, text, boolean) to authenticated;

-- Registration: how the customer pays. Interac to the driver = no LoadQ fee (for now).
create or replace function public.loadq_seat_set_intent(p_ids uuid[], p_intent text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_driver boolean := lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true'; n int;
begin
  if p_intent not in ('interac','cash') then return json_build_object('ok', false, 'error', 'bad_intent'); end if;
  if exists (select 1 from public.loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  update public.loadq_seats
     set pay_intent = p_intent,
         paid_to_driver = (p_intent = 'interac' and v_driver),
         fee_cents = case when p_intent = 'interac' and v_driver then 0 else fee_cents end,
         updated_at = now()
   where id = any(p_ids) and status = 'awaiting';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n, 'to_driver', p_intent = 'interac' and v_driver);
end $$;
revoke all on function public.loadq_seat_set_intent(uuid[], text) from public, anon;
grant execute on function public.loadq_seat_set_intent(uuid[], text) to authenticated;

-- The Interac card's data now says WHERE to send: the driver's preference, or LoadQ's address.
create or replace function public.loadq_seat_card(p_seat uuid)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select jsonb_build_object(
    'seat_id', s.id, 'seat_no', s.seat_no, 'status', s.status,
    'reference', coalesce(s.group_ref, s.reference),
    'fare_cents', case when s.group_ref is null then s.fare_cents
                  else (select sum(x.fare_cents) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'seat_nos', case when s.group_ref is null then jsonb_build_array(s.seat_no)
                else (select jsonb_agg(x.seat_no order by x.seat_no) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'passenger', s.passenger_name, 'phone', s.passenger_phone,
    'driver', d.full_name, 'make', v.make, 'model', v.model, 'color', v.color, 'plate', v.plate,
    'origin', initcap(split_part(qe.zone_id, '-', 1)),
    'destination', coalesce(ds.name, initcap(qe.destination_region)),
    'pay_to_driver', s.paid_to_driver,
    'pay_to', case when s.paid_to_driver then public.loadq_driver_interac_to(qe.driver_id) end)
  from public.loadq_seats s
  join public.queue_entries qe on qe.id = s.entry_id
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.destinations ds on ds.code = qe.destination_region
  where s.id = p_seat;
$function$;

-- The driver already holds the money for seats paid to them: their payout does not pay it again.
create or replace function public.loadq_payout_apply_adjustments()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_sum int; v_col int;
begin
  select coalesce(sum(amount_cents), 0) into v_sum from public.loadq_driver_adjustments
   where driver_id = NEW.driver_id and payout_id is null;
  if v_sum <> 0 then
    update public.loadq_driver_adjustments set payout_id = NEW.id, applied_at = now()
     where driver_id = NEW.driver_id and payout_id is null;
  end if;
  select coalesce(sum(fare_cents), 0) into v_col from public.loadq_seats
   where entry_ref = coalesce(NEW.entry_ref, NEW.entry_id) and status = 'paid' and paid_to_driver;
  if v_sum <> 0 or v_col <> 0 then
    update public.loadq_payouts set adjust_cents = v_sum, driver_collected_cents = v_col,
           net_cents = net_cents + v_sum - v_col where id = NEW.id;
  end if;
  return null;
end $$;

-- The seat lists (tablet + driver app) show how each customer pays and whether the driver holds it.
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
                 'reference', coalesce(s.group_ref, s.reference), 'paid_at', s.paid_at,
                 'kind', s.kind, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
                 'pay_intent', s.pay_intent, 'to_driver', s.paid_to_driver) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json))
  end
$function$;
