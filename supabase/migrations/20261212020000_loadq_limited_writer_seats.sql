-- Yannick Kid (limited writer) may register passengers and parcels and mark them paid again (Thomas, 2026-12-12:
-- "yannick can't enter passengers?" → "Register + mark paid"). Still out for him: the client list and profiles
-- (loadq_customer_*), the client card with refunds / credits / adjustments, the money record of a departure.
-- loadq_seat_may_manage now admits limited writers; loadq_seat_may_manage_full (the old rule) guards what stays closed.
create or replace function public.loadq_seat_may_manage_full(p_entry uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from drivers d where d.id = auth.uid() and d.is_admin)
      or exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid() and not w.limited)
      or exists (select 1 from queue_entries q where q.id = p_entry and q.driver_id = auth.uid())
$$;
revoke all on function public.loadq_seat_may_manage_full(uuid) from public, anon;
grant execute on function public.loadq_seat_may_manage_full(uuid) to authenticated;

create or replace function public.loadq_seat_may_manage(p_entry uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from drivers d where d.id = auth.uid() and d.is_admin)
      or exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid())
      or exists (select 1 from queue_entries q where q.id = p_entry and q.driver_id = auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.loadq_seat_adjust(p_seat uuid, p_kind text, p_method text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; ids uuid[]; v_total int; v_share int; v_departed boolean; v_digits text; v_led uuid; v_rref text; v_sent boolean;
begin
  if p_kind not in ('refund','credit') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if p_kind = 'refund' and coalesce(p_method, '') not in ('interac','cash') then return json_build_object('ok', false, 'error', 'refund_method'); end if;
  select * into s from public.loadq_seats where id = p_seat for update;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (public.loadq_seat_may_manage_full(coalesce(s.entry_id, s.entry_ref)) or public.loadq_sheet_is_lead()) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if s.status <> 'paid' then return json_build_object('ok', false, 'error', 'not_paid'); end if;
  if s.adjusted is not null then return json_build_object('ok', false, 'error', 'already_adjusted', 'adjusted', s.adjusted); end if;
  if s.method = 'credit' and p_kind = 'refund' then return json_build_object('ok', false, 'error', 'paid_by_credit'); end if;

  -- the customer's seats: same group reference on the same trip, paid, not yet adjusted
  select array_agg(x.id), sum(x.fare_cents)::int, sum(x.fare_cents - coalesce(x.fee_cents, 0))::int
    into ids, v_total, v_share
    from public.loadq_seats x
   where x.status = 'paid' and x.adjusted is null
     and (x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref));
  v_departed := exists (select 1 from public.loadq_payouts p where p.entry_ref = s.entry_ref);
  v_digits := nullif(right(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), 10), '');
  if p_kind = 'credit' and v_digits is null then return json_build_object('ok', false, 'error', 'credit_needs_phone'); end if;
  v_rref := public.loadq_seat_reference();

  insert into public.loadq_customer_ledger (phone_digits, name, kind, amount_cents, method, seat_id, reference, receipt_ref, reason, created_by)
  values (v_digits, s.passenger_name, p_kind, v_total, case when p_kind = 'refund' then p_method end, s.id,
          coalesce(s.group_ref, s.reference), v_rref, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid())
  returning id into v_led;

  if v_departed then
    -- the driver was paid for these seats: take their share back from their next payout
    insert into public.loadq_driver_adjustments (driver_id, amount_cents, ledger_id, seat_id, reason)
    values (s.driver_id, -v_share, v_led, s.id,
            (case p_kind when 'refund' then 'Remboursement ' else 'Crédit ' end) || coalesce(s.passenger_name, '') || ' · ' || coalesce(s.group_ref, s.reference));
    update public.loadq_seats set adjusted = p_kind, adjusted_at = now(), updated_at = now() where id = any(ids);
  else
    -- still in line: the seats leave the car (history kept), so the driver is never paid for them
    update public.loadq_seats set adjusted = p_kind, adjusted_at = now(), entry_id = null, updated_at = now() where id = any(ids);
    if s.entry_id is not null then perform public.loadq_seat_sync_entry(s.entry_id); end if;
  end if;

  perform public.loadq_log(s.zone_id, s.destination, p_kind, s.driver_id, null, null, null, array_length(ids, 1), false,
    coalesce(s.passenger_name, 'client') || ' · ' || to_char(v_total / 100.0, 'FM999990.00') || ' $' ||
    case when p_kind = 'refund' then ' · ' || p_method else '' end || ' · ' || coalesce(s.group_ref, s.reference));
  v_sent := public.loadq__send_adjust_receipt(v_led);
  return json_build_object('ok', true, 'kind', p_kind, 'amount_cents', v_total, 'seats', array_length(ids, 1),
    'departed', v_departed, 'driver_take_back_cents', case when v_departed then v_share else 0 end,
    'receipt_ref', v_rref, 'texted', v_sent, 'balance_cents', public.loadq_credit_balance(v_digits));
end $function$

;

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
  if not (public.loadq_seat_may_manage_full(p_entry) or public.loadq_can_write_list(null)) then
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
end $function$

;

CREATE OR REPLACE FUNCTION public.loadq_departure_record(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage_full(p_entry)
    then json_build_object('ok', false, 'error', 'forbidden')
    else (select json_build_object(
      'ok', true,
      'departed_at', p.departed_at, 'zone', p.zone_id, 'destination', p.destination,
      'driver', p.driver_name, 'driver_phone', p.driver_phone,
      'vehicle', p.vehicle_desc, 'plate', p.plate,
      'seats', p.seats,
      'gross_cents', p.gross_cents,
      'fee_cents', p.fee_cents, 'fee_tax_cents', p.fee_tax_cents,
      'fee_net_cents', p.fee_net_cents, 'tax_label', p.tax_label,
      'net_cents', p.net_cents,
      'status', p.status, 'verified_at', p.verified_at, 'sent_at', p.sent_at,
      'receipt_sent_at', p.receipt_sent_at,
      'lines', (select json_agg(json_build_object('seat_no', s.seat_no, 'name', s.passenger_name,
                        'channel', s.channel, 'method', s.method, 'reference', s.reference,
                        'fare_cents', s.fare_cents, 'paid_at', s.paid_at) order by s.seat_no)
                  from loadq_seats s where s.entry_id = p.entry_id and s.status = 'paid'))
      from loadq_payouts p where p.entry_id = p_entry) end
$function$

;

CREATE OR REPLACE FUNCTION public.loadq_departure_receipt(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage_full(p_entry)
    then json_build_object('ok', false, 'error', 'forbidden')
    else json_build_object(
      'ok', true,
      'driver', (select d.full_name from queue_entries q join drivers d on d.id = q.driver_id
                  where q.id = p_entry),
      'route',  (select q.zone_id || ' → ' || q.destination_region from queue_entries q
                  where q.id = p_entry),
      'lines', coalesce((
        select json_agg(json_build_object(
                 'seat_no', s.seat_no, 'name', s.passenger_name, 'channel', s.channel,
                 'method', s.method, 'status', s.status, 'reference', s.reference,
                 'fare_cents', s.fare_cents) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json),
      'paid_seats',   (select count(*) from loadq_seats s
                        where s.entry_id = p_entry and s.status = 'paid'),
      'unpaid_seats', (select count(*) from loadq_seats s
                        where s.entry_id = p_entry and s.status = 'awaiting'),
      -- 2026-12-07: money that went straight to the driver, and money still to collect on the way
      'to_driver_cents', coalesce((select sum(s.fare_cents) from loadq_seats s
                                 where s.entry_id = p_entry and s.status = 'paid' and s.paid_to_driver), 0),
      'owing_cents',  coalesce((select sum(s.fare_cents) from loadq_seats s
                                 where s.entry_id = p_entry and s.status = 'awaiting'), 0),
      'owing_to_driver', exists (select 1 from loadq_seats s where s.entry_id = p_entry and s.status = 'awaiting' and s.paid_to_driver),
      'gross_cents',  coalesce((select sum(s.fare_cents) from loadq_seats s
                                 where s.entry_id = p_entry and s.status = 'paid'), 0),
      'fee_cents',    coalesce((select sum(s.fee_cents) from loadq_seats s
                                 where s.entry_id = p_entry and s.status = 'paid'), 0),
      'net_cents',    coalesce((select sum(s.fare_cents - s.fee_cents) from loadq_seats s
                                 where s.entry_id = p_entry and s.status = 'paid'), 0),
      'payout', (select json_build_object('status', p.status, 'net_cents', p.net_cents,
                          'sent_at', p.sent_at, 'reference', p.reference)
                   from loadq_payouts p where p.entry_id = p_entry))
  end
$function$

;

CREATE OR REPLACE FUNCTION public.loadq_seat_customer(p_seat uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_d text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage_full(coalesce(s.entry_id, s.entry_ref)) and not public.loadq_sheet_is_lead() then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  v_d := nullif(right(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), 10), '');
  return json_build_object('ok', true,
    'seat', json_build_object('id', s.id, 'kind', s.kind, 'name', s.passenger_name, 'phone', s.passenger_phone, 'email', s.passenger_email,
      'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone, 'status', s.status, 'method', s.method,
      'fare_cents', s.fare_cents, 'reference', coalesce(s.group_ref, s.reference), 'channel', s.channel, 'created_at', s.created_at,
      'paid_at', s.paid_at, 'to_driver', s.paid_to_driver,
      'driver', (select full_name from public.drivers where id = coalesce(s.driver_id, (select q.driver_id from public.queue_entries q where q.id = s.entry_id))),
      'receipt_sent_at', s.receipt_sent_at, 'receipt_clicks', s.receipt_clicks, 'app_installed_at', s.app_installed_at,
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
end $function$

;

CREATE OR REPLACE FUNCTION public.loadq_customer_money(p_seat uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_digits text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (public.loadq_seat_may_manage_full(coalesce(s.entry_id, s.entry_ref)) or public.loadq_sheet_is_lead()) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  v_digits := nullif(right(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), 10), '');
  return json_build_object('ok', true, 'adjusted', s.adjusted, 'method', s.method,
    'balance_cents', public.loadq_credit_balance(v_digits),
    'ledger', coalesce((select json_agg(json_build_object('kind', l.kind, 'amount_cents', l.amount_cents, 'method', l.method,
        'reference', l.reference, 'receipt_ref', l.receipt_ref, 'at', l.created_at, 'texted', l.receipt_sent_at is not null,
        'by', (select full_name from public.drivers where id = l.created_by)) order by l.created_at desc)
      from public.loadq_customer_ledger l where v_digits is not null and l.phone_digits = v_digits), '[]'::json));
end $function$

;

CREATE OR REPLACE FUNCTION public.loadq_sheet_seats(p_zone text, p_dest text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$

;
