-- Thomas, 2026-12-11: "after two hours after marked departure, receipts should be sent and seats marked paid."
-- Every 5 min: a passenger seat still « non payé » 2 h after its car left is marked paid to the driver (method = what the
-- client chose: Interac or comptant; no fee), exactly as if the driver had tapped « Reçu ». That creates the trip in the
-- client's account (+ points, rating) and the regular "payé" receipt goes out with the next receipt run.
-- The « à payer au chauffeur » receipt at departure (2026-12-10) is switched off: one receipt, at +2 h, as paid.
-- Only departures from this switch-on time; parcels are left alone (the recipient may pay on delivery).
insert into public.loadq_settings (key, value) select 'auto_paid_from', now()::text
 where not exists (select 1 from public.loadq_settings where key = 'auto_paid_from');
update public.loadq_settings set value = '' where key = 'departure_receipt_from';

create or replace function public.loadq_seats_auto_paid()
returns int language plpgsql security definer set search_path to 'public' as $$
declare s record; n int := 0; v_m text;
begin
  for s in
    select x.* from public.loadq_seats x join public.loadq_payouts p on p.entry_ref = x.entry_ref
     where x.status = 'awaiting' and coalesce(x.kind, 'passenger') = 'passenger'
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
end $$;
revoke all on function public.loadq_seats_auto_paid() from public, anon, authenticated;

select cron.schedule('loadq-seats-auto-paid', '*/5 * * * *', $$select public.loadq_seats_auto_paid()$$);
