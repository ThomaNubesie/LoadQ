-- Passenger points (Thomas, 2026-12-05). Not redeemable yet — counted and shown in the app.
--   download via the receipt link 3,000 (once per phone number) · each paid trip 500 ·
--   each review 250 · referral 3,000 to the inviter AND 3,000 to the new passenger, at the new
--   passenger's first paid trip · cap 1,000,000 per passenger.
-- A passenger is identified by their 10-digit phone (tablet customers have no account yet; the
-- points are waiting for them when they create a passenger account with that number).
-- Amounts live in loadq_settings (points_*), so they can change without code.

insert into public.loadq_settings (key, value)
select k, v from (values ('points_download','3000'), ('points_trip','500'), ('points_review','250'),
                         ('points_referral','3000'), ('points_cap','1000000')) x(k, v)
where not exists (select 1 from public.loadq_settings s where s.key = x.k);

create table if not exists public.loadq_points_ledger (
  id           bigserial primary key,
  phone_digits text not null,
  passenger_id uuid,
  kind         text not null check (kind in ('download','trip','review','referral_inviter','referral_invited','adjust')),
  points       int  not null,
  ref          text not null,          -- what earned it; (kind, ref) is unique, so nothing is awarded twice
  note         text,
  created_at   timestamptz not null default now(),
  unique (kind, ref)
);
alter table public.loadq_points_ledger enable row level security;
create index if not exists loadq_points_ledger_phone on public.loadq_points_ledger (phone_digits);

alter table public.passengers add column if not exists invite_code text unique;
alter table public.passengers add column if not exists invited_by uuid references public.passengers(id);

create or replace function public.loadq__digits(p text) returns text language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10), '')
$$;

create or replace function public.loadq_points_balance(p_digits text)
returns int language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(points), 0)::int from public.loadq_points_ledger where phone_digits = public.loadq__digits(p_digits)
$$;
revoke all on function public.loadq_points_balance(text) from public, anon, authenticated;

-- The one place points are given: unique per (kind, ref), never past the cap.
create or replace function public.loadq_points_award(p_digits text, p_kind text, p_ref text, p_points int, p_note text default null)
returns int language plpgsql security definer set search_path to 'public' as $$
declare v_d text := public.loadq__digits(p_digits); v_cap int; v_bal int; v_pts int; v_pid uuid;
begin
  if v_d is null or length(v_d) <> 10 or coalesce(p_points, 0) <= 0 then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('loadq_points:' || v_d));
  v_cap := coalesce(nullif(public.loadq_setting('points_cap'), '')::int, 1000000);
  v_bal := public.loadq_points_balance(v_d);
  v_pts := least(p_points, v_cap - v_bal);
  if v_pts <= 0 then return 0; end if;
  select id into v_pid from public.passengers where public.loadq__digits(phone) = v_d order by created_at limit 1;
  insert into public.loadq_points_ledger (phone_digits, passenger_id, kind, points, ref, note)
  values (v_d, v_pid, p_kind, v_pts, p_ref, p_note)
  on conflict (kind, ref) do nothing;
  return case when found then v_pts else 0 end;
end $$;
revoke all on function public.loadq_points_award(text, text, text, int, text) from public, anon, authenticated;

-- ── trip (+ referral at the first trip) ────────────────────────────────────────────────────
create or replace function public.loadq_points_on_trip()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_d text := public.loadq__digits(NEW.phone_digits); p record; inv record;
begin
  if v_d is null then return null; end if;
  perform public.loadq_points_award(v_d, 'trip', NEW.reference, coalesce(nullif(public.loadq_setting('points_trip'),'')::int, 0), 'Voyage ' || NEW.reference);
  -- referral: this phone's passenger account was invited, and this is their first paid trip
  select * into p from public.passengers where public.loadq__digits(phone) = v_d and invited_by is not null order by created_at limit 1;
  if p.id is not null and (select count(distinct reference) from public.loadq_seat_trips where phone_digits = v_d) = 1 then
    select * into inv from public.passengers where id = p.invited_by;
    perform public.loadq_points_award(v_d, 'referral_invited', p.id::text, coalesce(nullif(public.loadq_setting('points_referral'),'')::int, 0), 'Bienvenue — invité par ' || coalesce(inv.full_name, ''));
    perform public.loadq_points_award(inv.phone, 'referral_inviter', p.id::text, coalesce(nullif(public.loadq_setting('points_referral'),'')::int, 0), 'Parrainage — ' || coalesce(p.full_name, ''));
  end if;
  return null;
exception when others then return null;   -- points never block a payment
end $$;
drop trigger if exists loadq_points_on_trip_trg on public.loadq_seat_trips;
create trigger loadq_points_on_trip_trg after insert on public.loadq_seat_trips
  for each row execute function public.loadq_points_on_trip();

-- ── review (passenger rates their trip in the app) ─────────────────────────────────────────
create or replace function public.loadq_points_on_review()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_phone text;
begin
  if NEW.rater_role <> 'passenger' then return null; end if;
  select phone into v_phone from public.passengers where id = NEW.rater_id;
  perform public.loadq_points_award(v_phone, 'review', coalesce(NEW.trip_kind, '') || ':' || NEW.trip_ref,
    coalesce(nullif(public.loadq_setting('points_review'),'')::int, 0), 'Avis de voyage');
  return null;
exception when others then return null;
end $$;
drop trigger if exists loadq_points_on_review_trg on public.loadq_reviews;
create trigger loadq_points_on_review_trg after insert on public.loadq_reviews
  for each row execute function public.loadq_points_on_review();

-- ── download through the receipt link (the app's first open claimed a receipt visit) ───────
create or replace function public.loadq_receipt_installed(p_ref text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int; m int; v_d text;
begin
  if p_ref is null or p_ref !~* '^LQ-[A-Z0-9]{3,16}$' then return 0; end if;
  update public.loadq_seats set app_installed_at = coalesce(app_installed_at, now())
   where coalesce(group_ref, reference) = upper(p_ref) and status <> 'released';
  get diagnostics n = row_count;
  update public.loadq_seat_trips set app_installed_at = coalesce(app_installed_at, now()) where reference = upper(p_ref);
  get diagnostics m = row_count;
  v_d := coalesce((select phone_digits from public.loadq_seat_trips where reference = upper(p_ref) and phone_digits is not null limit 1),
                  (select public.loadq__digits(passenger_phone) from public.loadq_seats where coalesce(group_ref, reference) = upper(p_ref) limit 1));
  perform public.loadq_points_award(v_d, 'download', 'dl:' || v_d, coalesce(nullif(public.loadq_setting('points_download'),'')::int, 0),
                                    'Téléchargement de l''app (lien ' || upper(p_ref) || ')');
  return n + m;
end $$;

-- ── the passenger app: my points + my invite link ──────────────────────────────────────────
create or replace function public.loadq_my_points()
returns json language plpgsql security definer set search_path to 'public' as $$
declare p public.passengers; v_d text;
begin
  select * into p from public.passengers where id = auth.uid();
  if p.id is null then return json_build_object('ok', false, 'error', 'not_a_passenger'); end if;
  if p.invite_code is null then
    loop
      begin
        update public.passengers set invite_code = upper(substr(md5(gen_random_uuid()::text), 1, 6)) where id = p.id returning * into p;
        exit;
      exception when unique_violation then null;
      end;
    end loop;
  end if;
  v_d := public.loadq__digits(p.phone);
  -- Trips taken before points existed (Thomas: "when they download the app yes"): credited the first
  -- time the passenger opens their points in the app. (kind, ref) uniqueness = never twice.
  perform public.loadq_points_award(v_d, 'trip', t.reference, coalesce(nullif(public.loadq_setting('points_trip'),'')::int, 0), 'Voyage ' || t.reference)
     from (select distinct reference from public.loadq_seat_trips where phone_digits = v_d) t;
  update public.loadq_points_ledger set passenger_id = p.id where phone_digits = v_d and passenger_id is null;
  return json_build_object('ok', true, 'balance', public.loadq_points_balance(v_d),
    'cap', coalesce(nullif(public.loadq_setting('points_cap'), '')::int, 1000000),
    'rules', json_build_object('download', public.loadq_setting('points_download'), 'trip', public.loadq_setting('points_trip'),
                               'review', public.loadq_setting('points_review'), 'referral', public.loadq_setting('points_referral')),
    'invite_code', p.invite_code, 'invite_link', 'https://loadq.ca/get/passager?i=' || p.invite_code,
    'invited_by', (select full_name from public.passengers where id = p.invited_by),
    'history', coalesce((select json_agg(json_build_object('kind', kind, 'points', points, 'note', note, 'at', created_at) order by created_at desc)
                         from public.loadq_points_ledger where phone_digits = v_d), '[]'::json));
end $$;
revoke all on function public.loadq_my_points() from public, anon;
grant execute on function public.loadq_my_points() to authenticated;

-- a new passenger records who invited them (once; not themselves; only before their first trip)
create or replace function public.loadq_passenger_set_inviter(p_code text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare p public.passengers; inv public.passengers;
begin
  select * into p from public.passengers where id = auth.uid();
  if p.id is null then return json_build_object('ok', false, 'error', 'not_a_passenger'); end if;
  if p.invited_by is not null then return json_build_object('ok', true, 'already', true); end if;
  select * into inv from public.passengers where invite_code = upper(btrim(coalesce(p_code, '')));
  if inv.id is null or inv.id = p.id then return json_build_object('ok', false, 'error', 'bad_code'); end if;
  if exists (select 1 from public.loadq_seat_trips where phone_digits = public.loadq__digits(p.phone)) then
    return json_build_object('ok', false, 'error', 'already_travelled'); end if;
  update public.passengers set invited_by = inv.id where id = p.id;
  return json_build_object('ok', true, 'inviter', inv.full_name);
end $$;
revoke all on function public.loadq_passenger_set_inviter(text) from public, anon;
grant execute on function public.loadq_passenger_set_inviter(text) to authenticated;

-- the deferred link carries the invite code too (rows still deleted after 2 h)
alter table public.loadq_install_hint add column if not exists invite text;
