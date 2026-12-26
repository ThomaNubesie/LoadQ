-- 2026-12-26 (Thomas): "the driver app is payable at 100 dollars per month payable by interac, cash, or link."
-- Decisions the same day:
--   * $100 / month PLUS TAX replaces both the C$30 app subscription and the $100/year membership (undertaking art. 3.3).
--   * Paid access starts 2027-01-01: every driver's free period ends then. 3 days' grace, suspended on day 4.
--   * Enforced in the app AND on the tablet (the queue_entries insert trigger), only the principal admin overrides.
--     A driver already on a line when suspended keeps that place (the trigger only stops NEW joins).
--   * Interac to the tablet's central account; cash only to DESIGNATED writers; card link = Stripe as today.
-- Reuses the unused 2026-09 membership scaffolding (loadq_memberships, never had a row). Enforcement stays OFF
-- (require_membership = 'false') until Thomas switches it on.

insert into public.loadq_settings (key, value) values
  ('membership_term_months', '1'),
  ('membership_grace_days',  '3'),
  ('membership_fee_cents',   '10000'),
  ('membership_tax_bp',      '1300'),        -- tax in basis points on top of the fee (13 % = Ontario HST); editable
  ('membership_starts_on',   '2027-01-01')
on conflict (key) do update set value = excluded.value, updated_at = now();

create or replace function public.loadq_membership_tax_cents()
returns integer language sql stable security definer set search_path to 'public' as $$
  select round(public.loadq_membership_fee_cents()
               * coalesce((select value::int from loadq_settings where key = 'membership_tax_bp'), 0) / 10000.0)::int
$$;
create or replace function public.loadq_membership_total_cents()
returns integer language sql stable security definer set search_path to 'public' as $$
  select public.loadq_membership_fee_cents() + public.loadq_membership_tax_cents()
$$;
create or replace function public.loadq_membership_starts_on()
returns date language sql stable security definer set search_path to 'public' as $$
  select coalesce((select nullif(value, '')::date from loadq_settings where key = 'membership_starts_on'), date '2027-01-01')
$$;
create or replace function public.loadq__today_to()
returns date language sql stable as $$ select (now() at time zone 'America/Toronto')::date $$;

-- Each driver's own Interac reference, put in the e-Transfer message so the Gmail matcher credits the right month.
alter table public.loadq_memberships add column if not exists pay_ref text;
create unique index if not exists loadq_memberships_pay_ref_key on public.loadq_memberships (upper(pay_ref));

-- Every payment, for history, receipts and who took the cash.
create table if not exists public.loadq_membership_payments (
  id            uuid primary key default gen_random_uuid(),
  driver_id     uuid not null references public.drivers(id) on delete cascade,
  paid_at       timestamptz not null default now(),
  method        text not null check (method in ('interac', 'cash', 'card')),
  fee_cents     integer not null,
  tax_cents     integer not null,
  amount_cents  integer not null,
  reference     text,
  received_by   uuid references public.drivers(id) on delete set null,
  period_from   date not null,
  period_to     date not null,
  note          text
);
create index if not exists loadq_membership_payments_driver on public.loadq_membership_payments (driver_id, paid_at desc);
alter table public.loadq_membership_payments enable row level security;
drop policy if exists "own payments" on public.loadq_membership_payments;
create policy "own payments" on public.loadq_membership_payments for select to authenticated using (driver_id = auth.uid());

-- Writers the principal admin designates to take cash.
create table if not exists public.loadq_cash_collectors (
  driver_id  uuid primary key references public.drivers(id) on delete cascade,
  added_by   uuid references public.drivers(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.loadq_cash_collectors enable row level security;   -- read through functions only

create or replace function public.loadq_is_cash_collector(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from loadq_cash_collectors c where c.driver_id = p_uid)
$$;

create or replace function public.loadq_cash_collector_set(p_driver uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  if p_on then
    insert into loadq_cash_collectors (driver_id, added_by) values (p_driver, auth.uid()) on conflict do nothing;
  else
    delete from loadq_cash_collectors where driver_id = p_driver;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- A driver's reference: LQ-A + 4 characters, unique across every LoadQ Interac reference.
create or replace function public.loadq_membership_ref(p_driver uuid)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v text; alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; i int;
begin
  select pay_ref into v from loadq_memberships where driver_id = p_driver;
  if v is not null then return v; end if;
  loop
    v := 'LQ-A';
    for i in 1..4 loop v := v || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from loadq_memberships where upper(pay_ref) = v)
          and not exists (select 1 from loadq_ride_requests where upper(pay_ref) = v)
          and not exists (select 1 from loadq_pickup_requests where upper(pay_ref) = v)
          and not exists (select 1 from loadq_seats where upper(reference) = v);
  end loop;
  insert into loadq_memberships (driver_id, pay_ref) values (p_driver, v)
  on conflict (driver_id) do update set pay_ref = coalesce(loadq_memberships.pay_ref, excluded.pay_ref);
  return (select pay_ref from loadq_memberships where driver_id = p_driver);
end $$;

-- Paid through (inclusive). Never paid: the day before paid access starts.
create or replace function public.loadq_membership_paid_until(p_driver uuid)
returns date language sql stable security definer set search_path to 'public' as $$
  select coalesce((select valid_until from loadq_memberships where driver_id = p_driver),
                  public.loadq_membership_starts_on() - 1)
$$;

create or replace function public.loadq_membership_ok(p_driver uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select
    -- a running free month (referral waiver) still counts
    exists (select 1 from drivers d where d.id = p_driver and d.waiver_until > now())
    or exists (select 1 from loadq_memberships m where m.driver_id = p_driver and m.waived_at is not null)
    or public.loadq__today_to() <= public.loadq_membership_paid_until(p_driver) + public.loadq_membership_grace_days()
$$;

create or replace function public.loadq_membership_due_at(p_driver uuid)
returns timestamptz language sql stable security definer set search_path to 'public' as $$
  select case when exists (select 1 from loadq_memberships m where m.driver_id = p_driver and m.waived_at is not null)
              then null
              else ((public.loadq_membership_paid_until(p_driver) + public.loadq_membership_grace_days() + 1)::timestamp
                    at time zone 'America/Toronto') end
$$;

-- What the driver app shows (screen C) and what the tablet shows next to a driver.
--   state: waived | active | due_soon (≤ 5 days left) | grace | suspended
create or replace function public.loadq_membership_status(p_driver uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare today date := public.loadq__today_to(); pu date := public.loadq_membership_paid_until(p_driver);
        g int := public.loadq_membership_grace_days(); waived boolean; free_until timestamptz; st text;
begin
  select m.waived_at is not null into waived from loadq_memberships m where m.driver_id = p_driver;
  select d.waiver_until into free_until from drivers d where d.id = p_driver and d.waiver_until > now();
  st := case when coalesce(waived, false) then 'waived'
             when free_until is not null then 'active'
             when today <= pu - 5 then 'active'
             when today <= pu then 'due_soon'
             when today <= pu + g then 'grace'
             else 'suspended' end;
  return json_build_object(
    'ok',             public.loadq_membership_ok(p_driver),
    'enforced',       public.loadq_require_membership(),
    'state',          st,
    'paid_until',     pu,
    'free_until',     free_until,
    'suspends_on',    case when coalesce(waived, false) then null else pu + g + 1 end,
    'days_left',      greatest(0, pu - today + 1),
    'starts_on',      public.loadq_membership_starts_on(),
    'fee_cents',      public.loadq_membership_fee_cents(),
    'tax_cents',      public.loadq_membership_tax_cents(),
    'total_cents',    public.loadq_membership_total_cents());
end $$;

-- The signed-in driver's own screen: status + Interac details + reference + last payments.
create or replace function public.loadq_my_membership()
returns json language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from drivers where id = uid) then
    return json_build_object('error', 'driver_required');
  end if;
  return (public.loadq_membership_status(uid)::jsonb || jsonb_build_object(
    'reference',    public.loadq_membership_ref(uid),
    'interac_to',   coalesce(nullif(public.loadq_setting('interac_central_to'), ''), null),
    'interac_name', coalesce(nullif(public.loadq_setting('interac_central_name'), ''), null),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('paid_at', p.paid_at, 'method', p.method,
                                   'amount_cents', p.amount_cents, 'period_to', p.period_to) order by p.paid_at desc)
                          from (select * from loadq_membership_payments where driver_id = uid
                                 order by paid_at desc limit 6) p), '[]'::jsonb)))::json;
end $$;

-- Record a month. Cash: a designated writer or the principal admin, on the tablet. Interac / card: an admin, or the
-- system (Gmail matcher / Stripe webhook, service role). Paying inside the grace continues from the due date; paying
-- after suspension starts today; paying before 2027-01-01 starts on 2027-01-01.
create or replace function public.loadq_record_membership_payment(p_driver uuid, p_amount_cents integer default null,
  p_method text default 'interac', p_reference text default null, p_card_issued boolean default false)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_m text := lower(btrim(coalesce(p_method, ''))); uid uuid := auth.uid();
        is_system boolean := (uid is null and current_user in ('postgres', 'service_role'));
        v_fee int := public.loadq_membership_fee_cents(); v_tax int := public.loadq_membership_tax_cents();
        v_total int := public.loadq_membership_fee_cents() + public.loadq_membership_tax_cents();
        v_amt int := coalesce(p_amount_cents, v_total);
        today date := public.loadq__today_to(); pu date; v_from date; v_until date; g int := public.loadq_membership_grace_days();
begin
  if v_m not in ('interac', 'cash', 'card') then return json_build_object('ok', false, 'error', 'bad_method'); end if;
  if p_driver is null or not exists (select 1 from drivers where id = p_driver) then
    return json_build_object('ok', false, 'error', 'driver_required');
  end if;
  if v_m = 'cash' then
    if not (is_system or public.loadq_sheet_is_lead() or public.loadq_is_cash_collector(uid)) then
      return json_build_object('ok', false, 'error', 'cash_not_allowed',
        'detail', 'Seul un écrivain désigné peut recevoir le comptant. / Only a designated writer can take cash.');
    end if;
  elsif not (is_system or exists (select 1 from drivers a where a.id = uid and a.is_admin) or public.loadq_sheet_is_lead()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_m = 'card' and nullif(btrim(coalesce(p_reference, '')), '') is null then
    return json_build_object('ok', false, 'error', 'reference_required');
  end if;
  if v_amt < v_total then
    return json_build_object('ok', false, 'error', 'amount_short', 'expected_cents', v_total, 'got_cents', v_amt);
  end if;

  pu := public.loadq_membership_paid_until(p_driver);
  v_from := case when today > pu + g then today                 -- suspended: a fresh month from today
                 else pu + 1 end;                               -- on time or in grace: continues from the due date
  v_from := greatest(v_from, public.loadq_membership_starts_on());
  v_until := (v_from + (public.loadq_membership_term_months() || ' months')::interval)::date - 1;

  insert into loadq_membership_payments (driver_id, method, fee_cents, tax_cents, amount_cents, reference,
                                         received_by, period_from, period_to)
  values (p_driver, v_m, v_fee, v_tax, v_amt, nullif(btrim(coalesce(p_reference, '')), ''), uid, v_from, v_until);

  insert into loadq_memberships (driver_id, paid_at, valid_until, amount_cents, method, reference, updated_at)
  values (p_driver, now(), v_until, v_amt, v_m, p_reference, now())
  on conflict (driver_id) do update
    set paid_at = now(), valid_until = v_until, amount_cents = excluded.amount_cents, method = excluded.method,
        reference = coalesce(excluded.reference, loadq_memberships.reference), notified_at = null, updated_at = now();

  perform public.loadq_log(null, null, 'profile_edit', p_driver, null, null, null, null, false,
    'Abonnement payé (' || v_m || ', ' || to_char(v_amt / 100.0, 'FM999990D00') || ' $) — actif jusqu''au ' || to_char(v_until, 'YYYY-MM-DD'));

  return json_build_object('ok', true, 'method', v_m, 'amount_cents', v_amt, 'period_from', v_from, 'valid_until', v_until);
end $$;

-- Gmail matcher: an e-Transfer whose message carries a driver's LQ-A reference.
create or replace function public.loadq_membership_match_interac(p_reference text, p_amount_cents integer default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_driver uuid; r json;
begin
  if auth.uid() is not null then raise exception 'not authorized'; end if;   -- service role only
  select driver_id into v_driver from loadq_memberships where upper(pay_ref) = upper(btrim(coalesce(p_reference, '')));
  if v_driver is null then return jsonb_build_object('matched', false, 'reason', 'no_match'); end if;
  r := public.loadq_record_membership_payment(v_driver, p_amount_cents, 'interac', upper(btrim(p_reference)));
  return jsonb_build_object('matched', (r->>'ok')::boolean, 'driver_id', v_driver) || r::jsonb;
end $$;

-- Tablet list: every driver's state, worst first.
create or replace function public.loadq_membership_board()
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v json;
begin
  if not exists (select 1 from drivers a where a.id = auth.uid() and a.is_admin)
     and not exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select json_agg(x order by x.sort_key, x.paid_until, x.name) into v from (
    select d.id as driver_id, d.full_name as name, upper(left(d.id::text, 8)) as driver_number, d.phone,
           s->>'state' as state, (s->>'paid_until')::date as paid_until, (s->>'suspends_on')::date as suspends_on,
           case s->>'state' when 'suspended' then 0 when 'grace' then 1 when 'due_soon' then 2 when 'active' then 3 else 4 end as sort_key
      from drivers d cross join lateral (select public.loadq_membership_status(d.id)::jsonb s) z
     where not coalesce(d.blocked, false)) x;
  return json_build_object('enforced', public.loadq_require_membership(),
    'total_cents', public.loadq_membership_total_cents(),
    'can_take_cash', public.loadq_sheet_is_lead() or public.loadq_is_cash_collector(auth.uid()),
    'drivers', coalesce(v, '[]'::json));
end $$;

-- The morning raffle doesn't register a suspended driver.
create or replace function public.loadq_raffle_eligible(p_uid uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.drivers d
                 where d.id = p_uid
                   and coalesce(d.blocked,false) = false
                   and coalesce(d.verified,false) = true
                   and (d.probation_waived_at is not null
                        or public.loadq_probation_end(d.id) <= now()))
     and exists(select 1 from public.vehicles v where v.driver_id = p_uid and v.is_active)
     and (not public.loadq_require_membership() or public.loadq_membership_ok(p_uid));
$$;

-- The line itself: a suspended driver can't be ADDED by anyone but the principal admin (his own app or a writer
-- on the tablet). Placed before the admin/writer early return, which used to skip the membership check.
create or replace function public.queue_entries_require_eligible()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare d public.drivers; v_until timestamptz;
begin
  select * into d from public.drivers where id = new.driver_id;

  -- Absolute, and checked before any caller is trusted. No admin, no list writer, no cron.
  if d.blocked then raise exception 'account is blocked'; end if;

  -- 2026-12-08 (Thomas): once marked « parti » — with or without passengers — the driver may not rejoin
  -- that lot for 8 hours by ANY path: his own app, a writer on the tablet, the raffle. Only the principal
  -- admin can put him back. System/cron inserts (no auth.uid) are not people and pass.
  if auth.uid() is not null and not public.loadq_sheet_is_lead() then
    v_until := public.loadq_parti_until(new.driver_id, new.zone_id);
    if v_until is not null then
      raise exception 'Parti de ce lot : retour possible à % — seul l''administrateur principal peut le remettre avant. / Marked gone from this lot: you can rejoin at %.',
        to_char(v_until at time zone 'America/Toronto', 'HH24:MI'), to_char(v_until at time zone 'America/Toronto', 'HH24:MI');
    end if;
  end if;

  if auth.uid() is null then return new; end if;

  -- 2026-12-26 (Thomas): $100/month driver access. Unpaid past the 3-day grace = suspended from joining any line,
  -- whoever adds him. Only the principal admin overrides.
  if public.loadq_require_membership() and not public.loadq_sheet_is_lead()
     and not public.loadq_membership_ok(new.driver_id) then
    raise exception 'Accès suspendu : abonnement de % $ non payé depuis le %. Payez dans LoadQ (Profil → Mon accès), par Interac ou en comptant à un écrivain désigné. / Access suspended: % $ monthly access unpaid since %. Pay in LoadQ (Profile → My access), by Interac, or cash to a designated writer.',
      to_char(public.loadq_membership_total_cents() / 100.0, 'FM999990D00'),
      to_char(public.loadq_membership_paid_until(new.driver_id) + 1, 'YYYY-MM-DD'),
      to_char(public.loadq_membership_total_cents() / 100.0, 'FM999990D00'),
      to_char(public.loadq_membership_paid_until(new.driver_id) + 1, 'YYYY-MM-DD');
  end if;

  -- 2026-12-20 PTC licence: vehicle no more than 10 model years old, enforced from the grace date (everyone, writers too).
  if now() >= coalesce(nullif(public.loadq_setting('vehicle_age_enforce_from'), '')::date, 'infinity'::date)
     and exists (select 1 from public.vehicles vv where vv.id = new.vehicle_id and public.loadq__vehicle_too_old(vv.year)) then
    raise exception 'Véhicule de plus de 10 ans : il ne peut plus servir pour LoadQ (règle du permis de la Ville d''Ottawa). Ajoutez un véhicule plus récent dans votre profil. / Vehicle older than 10 model years: it can no longer be used for LoadQ (City of Ottawa licence rule). Add a newer vehicle in your profile.';
  end if;

  -- 2026-12-09 (Thomas: "I should be the only one able to join from anywhere" … "a writer adding is not allowed"):
  -- a driver goes on a line only if he is at that lot — his phone placed him there in the last 10 minutes, or his
  -- latest position (under 10 minutes old) is within 1.5 × the lot's radius — whoever adds him (himself, a writer,
  -- an admin). Only the principal admin may add from anywhere. Not checked: the raffle (it checks the position
  -- itself) and automatic jobs (no auth.uid, returned above).
  if not public.loadq_sheet_is_lead()
     and coalesce(current_setting('loadq.raffle_insert', true), '') <> '1'
     -- 2026-12-11: a brand-new driver (account < 2 h) being onboarded at the lot by a writer has never sent a position
     and not (auth.uid() <> new.driver_id and d.created_at > now() - interval '2 hours')
     and not exists (select 1 from public.loadq_lot_visits v
                      where v.driver_id = new.driver_id and v.zone_id = new.zone_id and v.last_seen_at > now() - interval '10 minutes')
     and not exists (select 1 from public.zones z
                      where z.id = new.zone_id and z.latitude is not null
                        and d.current_lat is not null and d.location_at > now() - interval '10 minutes'
                        and public.loadq__dist_m(d.current_lat, d.current_lng, z.latitude, z.longitude) <= coalesce(z.radius_meters, 300) * 1.5)
  then
    -- Name the actual cause: no position, a stale one, or one too far away.
    raise exception '%',
      case
        when d.location_at is null then
          'Aucune position reçue de ce téléphone. Ouvrez LoadQ au lot et autorisez la localisation, puis réessayez. / This phone has never sent a position. Open LoadQ at the lot with location allowed, then try again.'
        when d.location_at < now() - interval '10 minutes' then
          'Dernière position il y a ' || greatest(1, (extract(epoch from (now() - d.location_at))/60)::int) ||
          ' min — LoadQ doit être ouvert au lot pour confirmer votre présence. / Last position ' ||
          greatest(1, (extract(epoch from (now() - d.location_at))/60)::int) ||
          ' min ago — LoadQ must be open at the lot to confirm you are there.'
        else
          'Votre position ne correspond pas à ce lot. Vous devez y être pour rejoindre la file. / Your position is not at this lot. You must be there to join its line.'
      end || ' Seul l''administrateur principal peut ajouter de partout. / Only the principal admin can add from anywhere.';
  end if;
  if exists (select 1 from public.drivers a where a.id = auth.uid() and a.is_admin) then return new; end if;
  if exists (select 1 from public.loadq_list_writer w where w.driver_id = auth.uid()) then return new; end if;

  if d.id is null then raise exception 'driver profile required to join the queue'; end if;
  if not coalesce(d.verified, false) then raise exception 'account must be verified to join the queue'; end if;

  if public.loadq_undertaking_required_for(new.driver_id)
     and not public.loadq_has_undertaking(new.driver_id) then
    raise exception 'you must accept the operating conditions before joining the queue';
  end if;
  return new;
end $function$;

revoke all on function public.loadq_membership_ref(uuid), public.loadq_record_membership_payment(uuid, integer, text, text, boolean),
  public.loadq_membership_match_interac(text, integer), public.loadq_cash_collector_set(uuid, boolean),
  public.loadq_membership_board(), public.loadq_my_membership(), public.loadq_membership_status(uuid)
  from public, anon;
grant execute on function public.loadq_record_membership_payment(uuid, integer, text, text, boolean),
  public.loadq_cash_collector_set(uuid, boolean), public.loadq_membership_board(), public.loadq_my_membership()
  to authenticated;
grant execute on function public.loadq_membership_match_interac(text, integer) to service_role;
