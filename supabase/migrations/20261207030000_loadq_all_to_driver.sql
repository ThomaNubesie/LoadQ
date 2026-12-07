-- For now every payment goes to the driver (Thomas, 2026-12-07: "should say paid to driver name. for
-- now everything goes to driver"). While loadq_settings 'interac_to_driver' is on, it covers cash too:
--   * choosing Interac OR Comptant at registration marks the seat as paid to the driver, no LoadQ fee;
--   * the tablet's « Comptant » records cash received BY THE DRIVER (loadq_seat_driver_collected);
--   * the customer card says who was paid (driver name).
-- Turning the setting off restores LoadQ collection for new registrations.

create or replace function public.loadq_seat_set_intent(p_ids uuid[], p_intent text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_driver boolean := lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true'; n int;
begin
  if p_intent not in ('interac','cash') then return json_build_object('ok', false, 'error', 'bad_intent'); end if;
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
end $$;
revoke all on function public.loadq_seat_set_intent(uuid[], text) from public, anon;
grant execute on function public.loadq_seat_set_intent(uuid[], text) to authenticated;

CREATE OR REPLACE FUNCTION public.loadq_seat_mark_unpaid(p_seat uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
         paid_to_driver = (s.pay_intent is not null and v_driver),
         -- the fee comes back unless it is an Interac-to-the-driver seat (no fee by design)
         fee_cents = case when s.pay_intent is not null and v_driver then 0 else public.loadq_seat_fee_cents() end,
         updated_at = now()
   where id = p_seat;
  delete from loadq_seat_trips where seat_id = p_seat;   -- re-recorded when it is paid again
  perform public.loadq_log(s.zone_id, s.destination, 'seat_unpaid', s.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true);
end $function$;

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
  if not public.loadq_seat_may_manage(coalesce(s.entry_id, s.entry_ref)) and not public.loadq_sheet_is_lead() then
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
end $function$;

-- Seats still waiting for cash right now follow the same rule.
update public.loadq_seats
   set paid_to_driver = true, fee_cents = 0, updated_at = now()
 where status = 'awaiting' and pay_intent = 'cash' and not paid_to_driver
   and lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) = 'true';

-- The departure receipt says what went straight to the driver and what is still to collect.
CREATE OR REPLACE FUNCTION public.loadq_departure_receipt(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage(p_entry)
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
$function$;
