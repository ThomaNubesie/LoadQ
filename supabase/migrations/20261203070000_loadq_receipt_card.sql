-- Receipt image cards (Thomas, 2026-12-03: "make the receipts mms with image card").
-- loadq-receipt-card draws a PNG from this data: ?seat=<seat uuid> (trip receipt, the customer's
-- seats) or ?ledger=<ledger uuid> (credit / refund receipt). The uuid is the unguessable key, like
-- the Interac card. Service role only.
create or replace function public.loadq_receipt_card_data(p_seat uuid default null, p_ledger uuid default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare s public.loadq_seats; l public.loadq_customer_ledger; p public.loadq_payouts;
begin
  if p_ledger is not null then
    select * into l from public.loadq_customer_ledger where id = p_ledger and kind in ('credit','refund');
    if l.id is null then return null; end if;
    select * into s from public.loadq_seats where id = l.seat_id;
  else
    select * into s from public.loadq_seats where id = p_seat;
    if s.id is null then return null; end if;
  end if;
  select * into p from public.loadq_payouts where entry_ref = s.entry_ref;
  return json_build_object(
    'kind', coalesce(l.kind, 'trip'),
    'name', coalesce(l.name, s.passenger_name),
    'amount_cents', coalesce(l.amount_cents,
       (select sum(x.fare_cents) from public.loadq_seats x where x.status = 'paid' and (x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref)))),
    'method', coalesce(l.method, s.method),
    'methods', (select array_agg(distinct x.method) from public.loadq_seats x where x.status = 'paid' and (x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref))),
    'reference', coalesce(l.reference, s.group_ref, s.reference),
    'receipt_ref', l.receipt_ref,
    'issued_at', coalesce(l.created_at, p.departed_at, s.paid_at, s.created_at),
    'trip_at', coalesce(p.departed_at, s.created_at),
    'seat_nos', (select array_agg(x.seat_no order by x.seat_no) from public.loadq_seats x
                  where x.id = s.id or (s.group_ref is not null and x.group_ref = s.group_ref)),
    'kind_seat', s.kind,
    'zone_name', coalesce((select name from public.zones where id = s.zone_id), s.zone_id),
    'city', initcap(split_part(coalesce(s.zone_id, ''), '-', 1)),
    'destination', s.destination,
    'driver', coalesce(p.driver_name, (select full_name from public.drivers where id = s.driver_id)),
    'car', coalesce(p.vehicle_desc, (select concat_ws(' ', v.make, v.model) from public.vehicles v where v.id = s.vehicle_id)),
    'color', (select v.color from public.vehicles v where v.id = s.vehicle_id),
    'plate', coalesce(p.plate, (select v.plate from public.vehicles v where v.id = s.vehicle_id)),
    'recipient', s.recipient_name);
end $$;
revoke all on function public.loadq_receipt_card_data(uuid, uuid) from public, anon, authenticated;
grant execute on function public.loadq_receipt_card_data(uuid, uuid) to service_role;
