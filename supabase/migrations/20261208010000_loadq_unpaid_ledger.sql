-- « Non payé » also removes the seat's payment row from the client ledger (added by the MacBook on
-- 2026-12-07, migration 20261207160000), so a reversed payment no longer shows in the client's history.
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
  -- 2026-12-08: the client ledger's payment row goes too (loadq_seat_ledger_payment writes it again on the next payment).
  delete from loadq_customer_ledger where seat_id = p_seat and kind = 'payment';
  perform public.loadq_log(s.zone_id, s.destination, 'seat_unpaid', s.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true);
end $function$;
