-- Parcels in the client database (Thomas, 2026-12-17: "people who send packages both sender and recipient should be entered
-- into the client database - we need to add email field to package"):
--  * loadq_seats.recipient_email; loadq_seat_set_details takes p_recipient_email (the old 6-argument version is dropped so
--    the tablet's named call cannot match two overloads — see 20261213150000);
--  * loadq_seats_customer_sync files the sender AND the recipient of a parcel (by phone), passengers as before;
--  * every parcel already registered is filed now.
alter table public.loadq_seats add column if not exists recipient_email text;

drop function if exists public.loadq_seat_set_details(uuid[], text, text, text, text, text);
CREATE OR REPLACE FUNCTION public.loadq_seat_set_details(p_ids uuid[], p_email text DEFAULT NULL::text, p_kind text DEFAULT 'passenger'::text, p_recipient_name text DEFAULT NULL::text, p_recipient_phone text DEFAULT NULL::text, p_dropoff text DEFAULT NULL::text, p_recipient_email text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_kind text := coalesce(nullif(p_kind, ''), 'passenger'); n int;
begin
  if v_kind not in ('passenger','parcel') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if exists (select 1 from loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_kind = 'parcel' and (nullif(btrim(coalesce(p_recipient_name, '')), '') is null) then
    return json_build_object('ok', false, 'error', 'recipient_required'); end if;
  update loadq_seats set
    kind = v_kind,
    passenger_email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), passenger_email),
    recipient_name  = case when v_kind = 'parcel' then btrim(p_recipient_name) end,
    recipient_phone = case when v_kind = 'parcel' then nullif(btrim(coalesce(p_recipient_phone, '')), '') end,
    recipient_email = case when v_kind = 'parcel' then nullif(lower(btrim(coalesce(p_recipient_email, ''))), '') end,
    -- A passenger has no hand-over point; switching a seat back clears it.
    -- Omitting p_dropoff on a parcel leaves whatever is already there.
    dropoff_note    = case when v_kind <> 'parcel' then null
                           when p_dropoff is null then dropoff_note
                           else nullif(btrim(p_dropoff), '') end,
    updated_at = now()
  where id = any(p_ids) and status <> 'released';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
end $function$;
revoke all on function public.loadq_seat_set_details(uuid[], text, text, text, text, text, text) from public, anon;
grant execute on function public.loadq_seat_set_details(uuid[], text, text, text, text, text, text) to authenticated;

create or replace function public.loadq_seats_customer_sync()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare d text := public.loadq__digits10(new.passenger_phone); r text := public.loadq__digits10(new.recipient_phone);
begin
  -- the passenger, or the parcel's sender
  if d is not null and d ~ '^\d{10}$' and nullif(btrim(new.passenger_name), '') is not null then
    insert into loadq_customers (phone_digits, name, email, created_by)
    values (d, btrim(new.passenger_name), nullif(btrim(new.passenger_email), ''), auth.uid())
    on conflict (phone_digits) do update
       set name = excluded.name, email = coalesce(excluded.email, loadq_customers.email), updated_at = now();
  end if;
  -- the parcel's recipient (2026-12-17)
  if coalesce(new.kind, 'passenger') = 'parcel' and r is not null and r ~ '^\d{10}$' and r is distinct from d
     and nullif(btrim(new.recipient_name), '') is not null then
    insert into loadq_customers (phone_digits, name, email, created_by)
    values (r, btrim(new.recipient_name), nullif(btrim(new.recipient_email), ''), auth.uid())
    on conflict (phone_digits) do update
       set name = excluded.name, email = coalesce(excluded.email, loadq_customers.email), updated_at = now();
  end if;
  return null;
exception when others then return null;   -- never block a seat on bookkeeping
end $$;

-- file every parcel already registered (senders and recipients)
insert into public.loadq_customers (phone_digits, name, email)
select distinct on (x.d) x.d, x.n, x.e from (
  select public.loadq__digits10(passenger_phone) d, btrim(passenger_name) n, nullif(btrim(passenger_email), '') e, created_at
    from public.loadq_seats where kind = 'parcel'
  union all
  select public.loadq__digits10(recipient_phone), btrim(recipient_name), nullif(btrim(recipient_email), ''), created_at
    from public.loadq_seats where kind = 'parcel') x
 where x.d ~ '^\d{10}$' and nullif(x.n, '') is not null
 order by x.d, x.created_at desc
on conflict (phone_digits) do nothing;
