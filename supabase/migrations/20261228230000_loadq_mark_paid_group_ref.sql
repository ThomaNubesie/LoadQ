-- 2026-12-28 (Thomas, live Berri → Ottawa trip): « Interac reçu » did nothing on seats added to a
-- booking. The tablet lists every seat of a booking under the booking's reference (= the first seat's
-- own reference) and sends it back as p_reference; mark_paid wrote it onto the seat, which violates
-- the unique reference, so the update failed and the seat stayed unpaid. Same for any multi-seat booking.
CREATE OR REPLACE FUNCTION public.loadq_seat_mark_paid(p_seat uuid, p_method text DEFAULT 'interac'::text, p_reference text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,''))); v_ref text := nullif(btrim(coalesce(p_reference,'')),'');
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
         -- 2026-12-28: a seat in a multi-seat booking is shown under the booking's reference (the
         -- first seat's own). « Interac reçu » sends that back, and writing it here broke the unique
         -- reference, so the seat never turned paid. Keep the seat's own reference unless the one
         -- typed is new (a real Interac number).
         reference = case when v_ref is null or v_ref = s.group_ref
                            or exists (select 1 from loadq_seats o where o.reference = v_ref and o.id <> p_seat)
                          then reference else v_ref end,
         collected_by = case when v_m = 'cash' then auth.uid() else collected_by end,
         updated_at = now()
   where id = p_seat;
  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_paid', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m, (s.fare_cents / 100.0)::numeric(10,2)::text || ' $',
                     coalesce(nullif(btrim(coalesce(p_reference,'')),''), s.reference)))
     from public.queue_entries qe where qe.id = s.entry_id;
  return json_build_object('ok', true, 'seat_no', s.seat_no);
end $function$;
