-- Clients get their own record (Thomas, 2026-12-08: "customers should have a profile as driver. customers who have
-- been entered before should automatically populate on typing. i need to add customers even when they are not
-- entered on a seat."). Until now a client only existed through his seats.
--   * loadq_customers: one row per client, keyed by the 10-digit phone. Filled from past seats; every seat
--     registered on the tablet keeps it up to date (trigger). Can be created without a seat.
--   * Writers + admins (the people at the tablet) can search, open, create and edit.

create table if not exists public.loadq_customers (
  id uuid primary key default gen_random_uuid(),
  phone_digits text unique check (phone_digits ~ '^\d{10}$'),
  name text not null,
  email text,
  notes text,
  passenger_id uuid references public.passengers(id) on delete set null,   -- same phone as an app account
  created_at timestamptz not null default now(),
  created_by uuid references public.drivers(id),
  updated_at timestamptz not null default now()
);
create index if not exists loadq_customers_name on public.loadq_customers (lower(name));
alter table public.loadq_customers enable row level security;
revoke all on public.loadq_customers from anon, authenticated;

create or replace function public.loadq__digits10(p text) returns text language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10), '')
$$;

-- Backfill: one client per phone, latest name and email from his seats / trips.
insert into public.loadq_customers (phone_digits, name, email, created_at)
select d, (array_agg(nm order by at desc) filter (where nm is not null))[1],
          (array_agg(em order by at desc) filter (where em is not null))[1], min(at)
  from (select public.loadq__digits10(s.passenger_phone) d, nullif(btrim(s.passenger_name), '') nm, nullif(btrim(s.passenger_email), '') em, s.created_at at
          from public.loadq_seats s where coalesce(s.kind, 'passenger') = 'passenger'
        union all
        select t.phone_digits, nullif(btrim(t.passenger_name), ''), nullif(btrim(t.passenger_email), ''), coalesce(t.paid_at, t.created_at)
          from public.loadq_seat_trips t) x
 where d ~ '^\d{10}$'
 group by d
having (array_agg(nm order by at desc) filter (where nm is not null))[1] is not null
on conflict (phone_digits) do nothing;
update public.loadq_customers c set passenger_id = p.id
  from public.passengers p where c.passenger_id is null and public.loadq__digits10(p.phone) = c.phone_digits;

-- Every seat registered on the tablet keeps the client up to date (name / email as last typed).
create or replace function public.loadq_seats_customer_sync()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare d text := public.loadq__digits10(new.passenger_phone);
begin
  if coalesce(new.kind, 'passenger') <> 'passenger' or d is null or d !~ '^\d{10}$' or nullif(btrim(new.passenger_name), '') is null then return null; end if;
  insert into loadq_customers (phone_digits, name, email, created_by)
  values (d, btrim(new.passenger_name), nullif(btrim(new.passenger_email), ''), auth.uid())
  on conflict (phone_digits) do update
     set name = excluded.name, email = coalesce(excluded.email, loadq_customers.email), updated_at = now();
  return null;
exception when others then return null;   -- never block a seat on bookkeeping
end $$;
drop trigger if exists loadq_seats_customer_sync on public.loadq_seats;
create trigger loadq_seats_customer_sync after insert or update of passenger_name, passenger_phone, passenger_email on public.loadq_seats
  for each row execute function public.loadq_seats_customer_sync();

-- Search as you type (name, phone digits or email).
create or replace function public.loadq_customer_search(p_q text, p_limit int default 8)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare q text := lower(btrim(coalesce(p_q, ''))); qd text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if not public.loadq_can_write_list(null) then return '[]'::json; end if;
  if length(q) < 2 then return '[]'::json; end if;
  return coalesce((
    select json_agg(x) from (
      select c.id, c.name, c.phone_digits as phone, c.email,
             (select count(*) from loadq_seats s where public.loadq__digits10(s.passenger_phone) = c.phone_digits and s.status <> 'released') as trips,
             (select max(s.created_at) from loadq_seats s where public.loadq__digits10(s.passenger_phone) = c.phone_digits) as last_at
        from loadq_customers c
       where lower(c.name) like '%' || q || '%'
          or (length(qd) >= 3 and c.phone_digits like '%' || qd || '%')
          or lower(coalesce(c.email, '')) like q || '%'
       order by (lower(c.name) like q || '%') desc, c.updated_at desc
       limit least(greatest(coalesce(p_limit, 8), 1), 30)) x), '[]'::json);
end $$;
revoke all on function public.loadq_customer_search(text, int) from public, anon;
grant execute on function public.loadq_customer_search(text, int) to authenticated;

-- Create or edit a client (no seat needed).
create or replace function public.loadq_customer_save(p_id uuid, p_name text, p_phone text, p_email text default null, p_notes text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare d text := public.loadq__digits10(p_phone); e text := nullif(lower(btrim(coalesce(p_email, ''))), ''); v_id uuid; other uuid;
begin
  if not public.loadq_can_write_list(null) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then return json_build_object('ok', false, 'error', 'name_required'); end if;
  if d is null or d !~ '^\d{10}$' then return json_build_object('ok', false, 'error', 'bad_phone'); end if;
  if e is not null and e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return json_build_object('ok', false, 'error', 'invalid_email'); end if;
  select id into other from loadq_customers where phone_digits = d and (p_id is null or id <> p_id);
  if other is not null then return json_build_object('ok', false, 'error', 'phone_exists', 'id', other); end if;
  if p_id is null then
    insert into loadq_customers (phone_digits, name, email, notes, created_by,
                                 passenger_id)
    values (d, btrim(p_name), e, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid(),
            (select p.id from passengers p where public.loadq__digits10(p.phone) = d limit 1))
    returning id into v_id;
  else
    update loadq_customers set name = btrim(p_name), phone_digits = d, email = e, notes = nullif(btrim(coalesce(p_notes, '')), ''), updated_at = now()
     where id = p_id returning id into v_id;
    if v_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.loadq_customer_save(uuid, text, text, text, text) from public, anon;
grant execute on function public.loadq_customer_save(uuid, text, text, text, text) to authenticated;

-- The client's profile: details, every trip (with driver), money (payments / refunds / credits), credit balance.
create or replace function public.loadq_customer_profile(p_id uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare c loadq_customers;
begin
  if not public.loadq_can_write_list(null) then return json_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into c from loadq_customers where id = p_id;
  if c.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  return json_build_object('ok', true,
    'customer', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone_digits, 'email', c.email, 'notes', c.notes,
                                  'created_at', c.created_at, 'has_app', c.passenger_id is not null,
                                  'created_by', (select full_name from drivers where id = c.created_by)),
    'credit_cents', coalesce(public.loadq_credit_balance(c.phone_digits), 0),
    'trips', coalesce((
      select json_agg(t order by t.at desc) from (
        select s.id as seat_id, s.created_at as at, s.seat_no, s.status, s.method, s.fare_cents, s.adjusted,
               coalesce(s.group_ref, s.reference) as reference, s.paid_to_driver as to_driver,
               (select full_name from drivers where id = coalesce(s.driver_id, (select q.driver_id from queue_entries q where q.id = s.entry_id))) as driver,
               coalesce((select name from zones where id = s.zone_id), s.zone_id) as zone, s.destination
          from loadq_seats s
         where public.loadq__digits10(s.passenger_phone) = c.phone_digits and coalesce(s.kind, 'passenger') = 'passenger'
           and s.status <> 'released'
         limit 100) t), '[]'::json),
    'money', coalesce((
      select json_agg(m order by m.created_at desc) from (
        select l.created_at, l.kind, l.amount_cents, l.method, l.reference, l.reason
          from loadq_customer_ledger l where l.phone_digits = c.phone_digits limit 100) m), '[]'::json));
end $$;
revoke all on function public.loadq_customer_profile(uuid) from public, anon;
grant execute on function public.loadq_customer_profile(uuid) to authenticated;

-- From a seat to its client's profile (customer card « Profil complet »).
create or replace function public.loadq_customer_for_seat(p_seat uuid)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select c.id from loadq_seats s join loadq_customers c on c.phone_digits = public.loadq__digits10(s.passenger_phone)
   where s.id = p_seat and public.loadq_can_write_list(null)
$$;
revoke all on function public.loadq_customer_for_seat(uuid) from public, anon;
grant execute on function public.loadq_customer_for_seat(uuid) to authenticated;
