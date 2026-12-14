-- Parcel receipts on (Thomas, 2026-12-13: wording approved, "adapt the email and auto-mark parcels paid"):
-- (1) parcels still unpaid 2 h after departure are marked paid to the driver like passenger seats (method = what was
--     chosen at registration); (2) loadq_settings.parcel_receipts = true → the « Reçu de colis » goes to sender and recipient.
CREATE OR REPLACE FUNCTION public.loadq_seats_auto_paid()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s record; n int := 0; v_m text;
begin
  for s in
    select x.* from public.loadq_seats x join public.loadq_payouts p on p.entry_ref = x.entry_ref
     where x.status = 'awaiting'   -- parcels too since 2026-12-13 (Thomas)
       and p.departed_at is not null and p.departed_at < now() - interval '2 hours'
       and p.departed_at >= coalesce(nullif(public.loadq_setting('auto_paid_from'), '')::timestamptz, 'infinity')
     for update of x skip locked
  loop
    v_m := case when s.pay_intent = 'interac' then 'interac' else 'cash' end;
    update public.loadq_seats set status = 'paid', method = v_m, paid_at = now(), paid_to_driver = true, fee_cents = 0,
           collected_by = s.driver_id, updated_at = now() where id = s.id;
    perform public.loadq_log(s.zone_id, s.destination, 'seat_paid', s.driver_id, null, null, null, s.seat_no, false,
      concat_ws(' · ', s.passenger_name, v_m || ' au chauffeur (auto, 2 h après le départ)',
                (s.fare_cents / 100.0)::numeric(10,2)::text || ' $', coalesce(s.group_ref, s.reference)));
    n := n + 1;
  end loop;
  return n;
end $function$;

update public.loadq_settings set value = 'true' where key = 'parcel_receipts';
