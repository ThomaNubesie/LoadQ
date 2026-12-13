-- Parcels get a receipt, to the sender AND the recipient (Thomas, 2026-12-13).
--
-- Today loadq_parcel_no_trip_receipt stamps receipt_sent_at = now() on INSERT for
-- any parcel. That is a suppression flag, not a record of a send: the row claims a
-- receipt went out while nothing ever did. LQ-TU7U (12 Dec, $30 Interac) showed it
-- — neither Rose-Colombo djaha nor Vakaramoko diaby had ever been sent anything.
--
-- Groundwork only. The switch stays OFF until loadq-receipt-card and
-- loadq-passenger-receipt are updated on the iMac, because a parcel going through
-- the passenger path today would be titled « Reçu de voyage » and reach the sender
-- alone.

-- Where the parcel is actually handed over. A parcel rides a line to its
-- destination but is given up at a point along it (Namur, on LQ-BF3T), and there
-- was nowhere to record that — it only ever existed in a text typed by hand.
alter table public.loadq_seats
  add column if not exists dropoff_note text;
comment on column public.loadq_seats.dropoff_note is
  'Where a parcel is handed over (e.g. "Namur"), when it differs from the line''s destination.';

-- Both parties of a parcel, ready for the sender to iterate. Returns nothing for a
-- passenger seat, and skips a number that is malformed: wrong length, or an area
-- code starting 0 or 1. It canNOT catch a well-formed but unassigned area code —
-- 263-588-1496 on LQ-TU7U passes this check and still failed at the carrier.
-- Delivery status is the only way to know, and nothing records it today.
create or replace function public.loadq_parcel_receipt_targets(p_seat uuid)
returns table(role text, name text, phone text)
language sql stable security definer set search_path = public as $$
  select x.role, x.name, x.phone from public.loadq_seats s
  cross join lateral (values
    ('sender',    s.passenger_name, nullif(right(regexp_replace(coalesce(s.passenger_phone,''),'\D','','g'),10),'')),
    ('recipient', s.recipient_name, nullif(right(regexp_replace(coalesce(s.recipient_phone,''),'\D','','g'),10),''))
  ) as x(role, name, phone)
  where s.id = p_seat and coalesce(s.kind,'passenger') = 'parcel'
    and x.phone is not null and length(x.phone) = 10
    -- a North American area code never starts 0 or 1
    and substr(x.phone,1,1) not in ('0','1');
$$;
grant execute on function public.loadq_parcel_receipt_targets(uuid) to authenticated;

-- The rollout switch. Flip to 'true' once the card and the sender understand parcels.
insert into public.loadq_settings (key, value) values ('parcel_receipts', 'false')
on conflict (key) do nothing;

-- Suppression now respects the switch: with it off nothing changes, with it on a
-- parcel enters the receipts queue like any other seat.
create or replace function public.loadq_parcel_no_trip_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if NEW.kind = 'parcel' and NEW.receipt_sent_at is null
     and lower(coalesce(public.loadq_setting('parcel_receipts'),'false')) <> 'true' then
    NEW.receipt_sent_at := now();
  end if;
  return NEW;
end $$;
