-- A normal payment belongs in the client's ledger too.
--
-- loadq_customer_ledger was only ever written by loadq_seat_adjust (credits and
-- refunds) and the credit-use trigger. So the client profile read "no receipts"
-- for everybody who simply paid: on 2026-12-07 the ledger held ONE row against
-- 109 paid seats in 30 days.
--
-- Done as a trigger rather than by editing each payer, because five functions
-- set a seat paid — mark_paid, match_interac, card_record, driver_collected and
-- the credit trigger — and a sixth would otherwise be missed later.

alter table public.loadq_customer_ledger drop constraint if exists loadq_customer_ledger_kind_check;
alter table public.loadq_customer_ledger add constraint loadq_customer_ledger_kind_check
  check (kind = any (array['credit','credit_use','refund','payment']));

-- receipt_ref is UNIQUE on the ledger, but the generator only checked
-- loadq_seats.reference — so it could hand out a ref that fails to insert.
create or replace function public.loadq_seat_reference()
returns text language plpgsql as $$
declare v text; alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
begin
  loop
    v := 'LQ-' || string_agg(substr(alphabet, 1 + floor(random()*length(alphabet))::int, 1), '')
         from generate_series(1,4);
    exit when not exists (select 1 from public.loadq_seats s where s.reference = v)
         and  not exists (select 1 from public.loadq_customer_ledger l where l.receipt_ref = v);
  end loop;
  return v;
end $$;

create or replace function public.loadq_seat_ledger_payment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_digits text;
begin
  if new.status <> 'paid' or old.status is not distinct from 'paid' then return null; end if;
  -- Paid from the customer's own credit: loadq_seat_use_credit already wrote a
  -- credit_use row for it. A payment row on top would show the seat twice.
  if coalesce(new.method,'') = 'credit' then return null; end if;
  -- Idempotent: re-marking a seat paid must not add a second receipt.
  if exists (select 1 from public.loadq_customer_ledger l
              where l.seat_id = new.id and l.kind = 'payment') then return null; end if;

  v_digits := nullif(right(regexp_replace(coalesce(new.passenger_phone,''), '\D', '', 'g'), 10), '');
  insert into public.loadq_customer_ledger
    (phone_digits, name, kind, amount_cents, method, seat_id, reference, receipt_ref, created_by, created_at)
  values (v_digits, new.passenger_name, 'payment', new.fare_cents, new.method, new.id,
          coalesce(new.group_ref, new.reference), public.loadq_seat_reference(),
          coalesce(auth.uid(), new.collected_by), coalesce(new.paid_at, now()));
  return null;
end $$;

drop trigger if exists loadq_seat_ledger_payment_trg on public.loadq_seats;
create trigger loadq_seat_ledger_payment_trg
  after update of status on public.loadq_seats
  for each row execute function public.loadq_seat_ledger_payment();
