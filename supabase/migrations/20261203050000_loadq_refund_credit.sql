-- Refunds and credits (Thomas, 2026-12-03): "we should be able to reimburse a client, with
-- reimburse receipt sent. we should be able to credit a customer with credit receipt sent."
-- Rules chosen by Thomas:
--   * refund: Interac or cash, as the customer prefers (the writer records which);
--   * credit: kept on the customer's PHONE NUMBER and pays their next seat automatically;
--   * after the car left, the driver's share (fare - LoadQ fee) is taken back from the driver's
--     NEXT payout (loadq_driver_adjustments, applied when that payout is created).
-- Before departure the seats simply leave the car (entry_id cleared, history kept), so the
-- driver is never paid for them. Who: admins + sheet writers (loadq_seat_may_manage).
-- Receipts: texted only when loadq_settings 'adjust_receipts_sms' = 'true' (OFF until Thomas
-- approves the wording).

alter table public.loadq_seats drop constraint if exists loadq_seats_method_check;
alter table public.loadq_seats add constraint loadq_seats_method_check check (method = any (array['card','interac','cash','credit']));
alter table public.loadq_seats add column if not exists adjusted text check (adjusted in ('refund','credit'));
alter table public.loadq_seats add column if not exists adjusted_at timestamptz;
alter table public.loadq_payouts add column if not exists adjust_cents int not null default 0;

create table if not exists public.loadq_customer_ledger (
  id             uuid primary key default gen_random_uuid(),
  phone_digits   text,                       -- 10 digits; the credit belongs to the number
  name           text,
  kind           text not null check (kind in ('credit','credit_use','refund')),
  amount_cents   int  not null,              -- credit +, credit_use -, refund + (money given back)
  method         text,                       -- refund: interac | cash ; credit_use: 'seat'
  seat_id        uuid,                       -- origin seat (credit/refund) or the seat it paid (credit_use)
  reference      text,                       -- the original booking reference
  receipt_ref    text unique,                -- the receipt's own reference (credit/refund)
  reason         text,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  receipt_sent_at timestamptz,
  receipt_error  text
);
alter table public.loadq_customer_ledger enable row level security;
create index if not exists loadq_customer_ledger_phone on public.loadq_customer_ledger (phone_digits);

create table if not exists public.loadq_driver_adjustments (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null,
  amount_cents int  not null,                -- negative: taken back from the next payout
  ledger_id    uuid references public.loadq_customer_ledger(id),
  seat_id      uuid,
  reason       text,
  created_at   timestamptz not null default now(),
  payout_id    uuid,
  applied_at   timestamptz
);
alter table public.loadq_driver_adjustments enable row level security;

insert into public.loadq_settings (key, value)
select 'adjust_receipts_sms', 'false' where not exists (select 1 from public.loadq_settings where key = 'adjust_receipts_sms');

create or replace function public.loadq_credit_balance(p_digits text)
returns int language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(amount_cents) filter (where kind in ('credit','credit_use')), 0)::int
    from public.loadq_customer_ledger where phone_digits = right(regexp_replace(coalesce(p_digits,''), '\D', '', 'g'), 10)
$$;
revoke all on function public.loadq_credit_balance(text) from public, anon;
grant execute on function public.loadq_credit_balance(text) to authenticated;

-- ── the next payout carries the pending take-backs ─────────────────────────────────────────
create or replace function public.loadq_payout_apply_adjustments()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_sum int;
begin
  select coalesce(sum(amount_cents), 0) into v_sum from public.loadq_driver_adjustments
   where driver_id = NEW.driver_id and payout_id is null;
  if v_sum <> 0 then
    update public.loadq_driver_adjustments set payout_id = NEW.id, applied_at = now()
     where driver_id = NEW.driver_id and payout_id is null;
    update public.loadq_payouts set adjust_cents = v_sum, net_cents = net_cents + v_sum where id = NEW.id;
  end if;
  return null;
end $$;
drop trigger if exists loadq_payout_apply_adjustments_trg on public.loadq_payouts;
create trigger loadq_payout_apply_adjustments_trg after insert on public.loadq_payouts
  for each row execute function public.loadq_payout_apply_adjustments();

-- ── receipt texts ──────────────────────────────────────────────────────────────────────────
create or replace function public.loadq_adjust_receipt_text(p_ledger uuid)
returns text language sql stable security definer set search_path to 'public' as $$
  select case when l.kind = 'credit' then
      'Bonjour, nous avons crédité ' || x.amt_fr || ' à votre compte LOADQ pour votre place du ' || x.day_fr || ' (' || x.route_fr || ', réf. ' || l.reference || '). ' ||
      'Ce crédit paiera automatiquement votre prochaine place réservée avec ce numéro. Reçu de crédit : ' || l.receipt_ref || E'\n' ||
      'Hello, we have credited ' || x.amt_en || ' to your LOADQ account for your seat on ' || x.day_en || ' (' || x.route_en || ', ref. ' || l.reference || '). ' ||
      'This credit will automatically pay your next seat booked with this number. Credit receipt: ' || l.receipt_ref || E'\n- Concord Express Co Inc.'
    else
      'Bonjour, nous vous avons remboursé ' || x.amt_fr || case when l.method = 'cash' then ' en argent comptant' else ' par virement Interac' end ||
      ' pour votre place du ' || x.day_fr || ' (' || x.route_fr || ', réf. ' || l.reference || '). Reçu de remboursement : ' || l.receipt_ref || E'\n' ||
      'Hello, we refunded you ' || x.amt_en || case when l.method = 'cash' then ' in cash' else ' by Interac e-Transfer' end ||
      ' for your seat on ' || x.day_en || ' (' || x.route_en || ', ref. ' || l.reference || '). Refund receipt: ' || l.receipt_ref || E'\n- Concord Express Co Inc.'
    end
  from public.loadq_customer_ledger l
  left join public.loadq_seats s on s.id = l.seat_id
  left join public.zones z on z.id = s.zone_id
  cross join lateral (select
      to_char(l.amount_cents / 100.0, 'FM999990.00') as n,
      (coalesce(s.created_at, l.created_at) at time zone 'America/Toronto') as t,
      case s.destination when 'montreal' then 'Montréal' when 'ottawa' then 'Ottawa' when 'quebec' then 'Québec'
                         when 'gatineau' then 'Gatineau' else initcap(coalesce(s.destination, '')) end as dest) b
  cross join lateral (select
      replace(b.n, '.', ',') || ' $' as amt_fr, '$' || b.n as amt_en,
      case when extract(day from b.t)::int = 1 then '1er' else extract(day from b.t)::int::text end || ' ' ||
        (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from b.t)::int] as day_fr,
      to_char(b.t, 'FMMonth') || ' ' || extract(day from b.t)::int as day_en,
      coalesce(z.name, s.zone_id, '?') || ' -> ' || b.dest as route_fr,
      coalesce(z.name, s.zone_id, '?') || ' to ' || b.dest as route_en) x
  where l.id = p_ledger
$$;
revoke all on function public.loadq_adjust_receipt_text(uuid) from public, anon, authenticated;

create or replace function public.loadq__send_adjust_receipt(p_ledger uuid)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare l public.loadq_customer_ledger; v_key text; v_body text;
begin
  select * into l from public.loadq_customer_ledger where id = p_ledger;
  if l.id is null or l.phone_digits is null or l.receipt_sent_at is not null then return false; end if;
  if lower(coalesce(public.loadq_setting('adjust_receipts_sms'), 'false')) <> 'true' then return false; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  v_body := public.loadq_adjust_receipt_text(p_ledger);
  if v_key is null or v_body is null then return false; end if;
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body := jsonb_build_object('to', l.phone_digits, 'kind', l.kind || '_receipt', 'reference', l.receipt_ref, 'body', v_body),
    timeout_milliseconds := 30000);
  update public.loadq_customer_ledger set receipt_sent_at = now() where id = p_ledger;
  return true;
end $$;
revoke all on function public.loadq__send_adjust_receipt(uuid) from public, anon, authenticated;

-- ── refund / credit a customer (all their seats) ───────────────────────────────────────────
create or replace function public.loadq_seat_adjust(p_seat uuid, p_kind text, p_method text default null, p_reason text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; ids uuid[]; v_total int; v_share int; v_departed boolean; v_digits text; v_led uuid; v_rref text; v_sent boolean;
begin
  if p_kind not in ('refund','credit') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if p_kind = 'refund' and coalesce(p_method, '') not in ('interac','cash') then return json_build_object('ok', false, 'error', 'refund_method'); end if;
  select * into s from public.loadq_seats where id = p_seat for update;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (public.loadq_seat_may_manage(coalesce(s.entry_id, s.entry_ref)) or public.loadq_sheet_is_lead()) then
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
end $$;
revoke all on function public.loadq_seat_adjust(uuid, text, text, text) from public, anon;
grant execute on function public.loadq_seat_adjust(uuid, text, text, text) to authenticated;

-- ── a credit pays the next seat automatically ──────────────────────────────────────────────
create or replace function public.loadq_seat_use_credit()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_digits text; v_bal int;
begin
  if NEW.status <> 'awaiting' or NEW.channel <> 'point' then return null; end if;
  v_digits := nullif(right(regexp_replace(coalesce(NEW.passenger_phone, ''), '\D', '', 'g'), 10), '');
  if v_digits is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('loadq_credit:' || v_digits));
  v_bal := public.loadq_credit_balance(v_digits);
  if v_bal < NEW.fare_cents then return null; end if;
  insert into public.loadq_customer_ledger (phone_digits, name, kind, amount_cents, method, seat_id, reference, created_by)
  values (v_digits, NEW.passenger_name, 'credit_use', -NEW.fare_cents, 'seat', NEW.id, coalesce(NEW.group_ref, NEW.reference), auth.uid());
  update public.loadq_seats set status = 'paid', method = 'credit', paid_at = now(), updated_at = now() where id = NEW.id;
  return null;
end $$;
drop trigger if exists loadq_seat_use_credit_trg on public.loadq_seats;
create trigger loadq_seat_use_credit_trg after insert on public.loadq_seats
  for each row execute function public.loadq_seat_use_credit();

-- ── the customer card shows the credit balance and the adjustments ─────────────────────────
create or replace function public.loadq_customer_money(p_seat uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_digits text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not (public.loadq_seat_may_manage(coalesce(s.entry_id, s.entry_ref)) or public.loadq_sheet_is_lead()) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  v_digits := nullif(right(regexp_replace(coalesce(s.passenger_phone, ''), '\D', '', 'g'), 10), '');
  return json_build_object('ok', true, 'adjusted', s.adjusted, 'method', s.method,
    'balance_cents', public.loadq_credit_balance(v_digits),
    'ledger', coalesce((select json_agg(json_build_object('kind', l.kind, 'amount_cents', l.amount_cents, 'method', l.method,
        'reference', l.reference, 'receipt_ref', l.receipt_ref, 'at', l.created_at, 'texted', l.receipt_sent_at is not null,
        'by', (select full_name from public.drivers where id = l.created_by)) order by l.created_at desc)
      from public.loadq_customer_ledger l where v_digits is not null and l.phone_digits = v_digits), '[]'::json));
end $$;
revoke all on function public.loadq_customer_money(uuid) from public, anon;
grant execute on function public.loadq_customer_money(uuid) to authenticated;

-- ── writer cash: cash handed back is no longer to be remitted ──────────────────────────────
create or replace function public.loadq_writer_cash(p_writer uuid default null::uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare w uuid := coalesce(p_writer, auth.uid()); today date := (now() at time zone 'America/Toronto')::date;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'sign_in'); end if;
  if w <> auth.uid() and not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  return jsonb_build_object('ok', true,
    'today_cents', coalesce((select sum(fare_cents) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today), 0)
                 - coalesce((select sum(amount_cents) from public.loadq_customer_ledger where created_by = w and kind = 'refund' and method = 'cash'
                              and (created_at at time zone 'America/Toronto')::date = today), 0),
    'today_count', (select count(*) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today),
    'refunded_cash_today_cents', coalesce((select sum(amount_cents) from public.loadq_customer_ledger where created_by = w and kind = 'refund'
                              and method = 'cash' and (created_at at time zone 'America/Toronto')::date = today), 0),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'cents', c, 'count', n) order by d desc)
                        from (select (paid_at at time zone 'America/Toronto')::date d, sum(fare_cents) c, count(*) n
                                from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                                 and paid_at > now() - interval '30 days' group by 1) x), '[]'::jsonb));
end $function$;
