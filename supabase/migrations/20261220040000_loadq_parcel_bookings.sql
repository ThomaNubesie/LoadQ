-- Parcels booked from the client app (Thomas, 2026-12-20; mockup ~/Downloads/loadq-client-parcel-uber-style.html).
-- The client fills everything in on the phone and gets a drop-off code (P-1234). At the lot the writer types the code
-- on the tablet: the parcel form fills itself in, the seat is created as today, and the booking is linked to it.
-- Price (Thomas): lot to lot by size — envelope 30 $, box 50 $, large 75 $; delivered to an ADDRESS — Kolis pricing
-- (kolis_consumer_price, door). Payment is not taken in the app: it happens at the drop-off exactly as today
-- (Interac text or cash), so nothing here moves money.

create table if not exists public.loadq_parcel_bookings (
  id               uuid primary key default gen_random_uuid(),
  code             text not null,
  passenger_id     uuid not null,
  sender_name      text,
  sender_phone     text,
  sender_email     text,
  from_zone_id     text not null references public.zones(id),
  to_zone_id       text references public.zones(id),          -- delivered to a LoadQ lot …
  to_address       text,                                        -- … or to an address
  to_city          text,
  recipient_name   text not null,
  recipient_phone  text not null,
  recipient_email  text,
  size             text not null check (size in ('envelope','box','large')),
  note             text,
  payer            text not null check (payer in ('sender','recipient','split')),
  pay_method       text not null check (pay_method in ('interac','cash')),
  price_cents      integer not null,
  price_source     text not null check (price_source in ('lot_size','kolis')),
  status           text not null default 'booked' check (status in ('booked','dropped','cancelled')),
  seat_id          uuid references public.loadq_seats(id) on delete set null,
  dropped_at       timestamptz,
  dropped_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (to_zone_id is not null or to_address is not null)
);
create unique index if not exists loadq_parcel_bookings_code_open on public.loadq_parcel_bookings (code) where status = 'booked';
create index if not exists loadq_parcel_bookings_passenger on public.loadq_parcel_bookings (passenger_id, created_at desc);
alter table public.loadq_parcel_bookings enable row level security;   -- no policies: RPCs only
revoke all on public.loadq_parcel_bookings from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Price. Lot to lot: by size (settings, defaults = Thomas's 30/50/75 $). To an address: Kolis door price.
create or replace function public.loadq_parcel_price(p_from_zone text, p_to_zone text, p_to_city text, p_size text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_from text; v_k jsonb;
begin
  if p_size not in ('envelope','box','large') then return jsonb_build_object('ok', false, 'error', 'bad_size'); end if;
  select region into v_from from zones where id = p_from_zone and is_active;
  if v_from is null then return jsonb_build_object('ok', false, 'error', 'bad_from_lot'); end if;
  if p_to_zone is not null then
    if not exists (select 1 from zones where id = p_to_zone and is_active) then return jsonb_build_object('ok', false, 'error', 'bad_to_lot'); end if;
    return jsonb_build_object('ok', true, 'source', 'lot_size', 'price_cents',
      case p_size when 'envelope' then coalesce(nullif(public.loadq_setting('parcel_lot_envelope_cents'),'')::int, 3000)
                  when 'box'      then coalesce(nullif(public.loadq_setting('parcel_lot_box_cents'),'')::int, 5000)
                  else                 coalesce(nullif(public.loadq_setting('parcel_lot_large_cents'),'')::int, 7500) end);
  end if;
  if coalesce(btrim(p_to_city), '') = '' then return jsonb_build_object('ok', false, 'error', 'bad_to_city'); end if;
  -- Kolis sizes: envelope / small (= our box) / large
  v_k := public.kolis_consumer_price(case p_size when 'box' then 'small' else p_size end, 'door', v_from, p_to_city);
  if coalesce((v_k->>'price_cents')::int, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'no_kolis_price'); end if;
  return jsonb_build_object('ok', true, 'source', 'kolis', 'price_cents', (v_k->>'price_cents')::int, 'km', (v_k->>'km')::int);
end $$;
revoke all on function public.loadq_parcel_price(text,text,text,text) from public, anon;
grant execute on function public.loadq_parcel_price(text,text,text,text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Book. The price is computed here, never taken from the phone.
create or replace function public.loadq_parcel_book(
  p_from_zone text, p_to_zone text, p_to_address text, p_to_city text,
  p_recipient_name text, p_recipient_phone text, p_recipient_email text,
  p_size text, p_note text, p_payer text, p_pay_method text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); v_p jsonb; v_code text; v_id uuid; s record; tries int := 0; v_key text; v_body text;
begin
  if me is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if coalesce(btrim(p_recipient_name), '') = '' then return jsonb_build_object('ok', false, 'error', 'recipient_name'); end if;
  if length(regexp_replace(coalesce(p_recipient_phone, ''), '\D', '', 'g')) < 10 then return jsonb_build_object('ok', false, 'error', 'recipient_phone'); end if;
  if coalesce(btrim(p_recipient_email), '') <> '' and p_recipient_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'recipient_email'); end if;
  if p_payer not in ('sender','recipient','split') then return jsonb_build_object('ok', false, 'error', 'payer'); end if;
  if p_pay_method not in ('interac','cash') then return jsonb_build_object('ok', false, 'error', 'pay_method'); end if;
  if p_to_zone is null and coalesce(btrim(p_to_address), '') = '' then return jsonb_build_object('ok', false, 'error', 'destination'); end if;
  if (select count(*) from loadq_parcel_bookings where passenger_id = me and status = 'booked') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many_open'); end if;

  v_p := public.loadq_parcel_price(p_from_zone, p_to_zone, case when p_to_zone is null then p_to_city end, p_size);
  if not (v_p->>'ok')::boolean then return v_p; end if;

  select full_name, phone, email into s from passengers where id = me;
  loop
    tries := tries + 1;
    v_code := 'P-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from loadq_parcel_bookings where code = v_code and status = 'booked');
    if tries > 30 then return jsonb_build_object('ok', false, 'error', 'no_code'); end if;
  end loop;

  insert into loadq_parcel_bookings (code, passenger_id, sender_name, sender_phone, sender_email, from_zone_id, to_zone_id,
      to_address, to_city, recipient_name, recipient_phone, recipient_email, size, note, payer, pay_method, price_cents, price_source)
  values (v_code, me, s.full_name, s.phone, s.email, p_from_zone, p_to_zone,
      case when p_to_zone is null then btrim(p_to_address) end, case when p_to_zone is null then lower(btrim(p_to_city)) end,
      btrim(p_recipient_name), btrim(p_recipient_phone), nullif(btrim(coalesce(p_recipient_email, '')), ''),
      p_size, nullif(btrim(coalesce(p_note, '')), ''), p_payer, p_pay_method, (v_p->>'price_cents')::int, v_p->>'source')
  returning id into v_id;

  -- Same alert as a door-to-door reservation, to Thomas only, with everything the client filled in.
  begin
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
    v_body := 'LoadQ — Nouveau colis réservé / New parcel booking'
      || E'\nCode : ' || v_code
      || E'\nExpéditeur : ' || coalesce(s.full_name, '?') || coalesce(' · ' || s.phone, '') || coalesce(' · ' || nullif(s.email, ''), '')
      || E'\nDépôt : ' || coalesce((select name from zones where id = p_from_zone), p_from_zone)
      || E'\nLivraison : ' || coalesce((select name from zones where id = p_to_zone), btrim(p_to_address))
      || E'\nDestinataire : ' || btrim(p_recipient_name) || ' · ' || btrim(p_recipient_phone) || coalesce(' · ' || nullif(btrim(coalesce(p_recipient_email, '')), ''), '')
      || E'\nTaille : ' || case p_size when 'envelope' then 'enveloppe' when 'box' then 'boîte' else 'grand' end
      || E'\nPrix : ' || to_char((v_p->>'price_cents')::int / 100.0, 'FM999990.00') || ' $ (' || case v_p->>'source' when 'kolis' then 'tarif Kolis, adresse' else 'lot à lot' end || ')'
      || E'\nQui paie : ' || case p_payer when 'sender' then 'expéditeur' when 'recipient' then 'destinataire' else 'partagé' end
      || ' · ' || case p_pay_method when 'interac' then 'Interac' else 'comptant' end
      || coalesce(E'\nNote : ' || nullif(btrim(coalesce(p_note, '')), ''), '')
      || E'\n- Concord Express Co Inc.';
    perform net.http_post(url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_key),
      body := jsonb_build_object('to', '+16138622639', 'body', v_body));
  exception when others then null;
  end;

  return jsonb_build_object('ok', true, 'id', v_id, 'code', v_code, 'price_cents', (v_p->>'price_cents')::int, 'source', v_p->>'source');
end $$;
revoke all on function public.loadq_parcel_book(text,text,text,text,text,text,text,text,text,text,text) from public, anon;
grant execute on function public.loadq_parcel_book(text,text,text,text,text,text,text,text,text,text,text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- The client's parcels (last 30 days), with the driver once the parcel is on a car.
create or replace function public.loadq_my_parcels()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select b.id, b.code, b.status, b.created_at, b.size, b.price_cents, b.price_source, b.payer, b.pay_method,
           b.recipient_name, b.recipient_phone, b.note,
           (select name from zones where id = b.from_zone_id) as from_lot,
           (select address from zones where id = b.from_zone_id) as from_lot_address,
           (select latitude from zones where id = b.from_zone_id) as from_lat,
           (select longitude from zones where id = b.from_zone_id) as from_lng,
           coalesce((select name from zones where id = b.to_zone_id), b.to_address) as to_label,
           st.status as seat_status, st.parcel_eta, st.paid_at,
           d.full_name as driver_name, d.phone as driver_phone,
           concat_ws(' · ', nullif(concat_ws(' ', v.make, v.model), ''), v.color) as vehicle,
           q.status as entry_status
      from loadq_parcel_bookings b
      left join loadq_seats st on st.id = b.seat_id
      left join drivers d on d.id = st.driver_id
      left join vehicles v on v.id = st.vehicle_id
      left join queue_entries q on q.id = st.entry_id
     where b.passenger_id = auth.uid() and auth.uid() is not null
       and b.created_at > now() - interval '30 days'
     limit 20) x
$$;
revoke all on function public.loadq_my_parcels() from public, anon;
grant execute on function public.loadq_my_parcels() to authenticated;

create or replace function public.loadq_parcel_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  update loadq_parcel_bookings set status = 'cancelled', updated_at = now()
   where id = p_id and passenger_id = auth.uid() and status = 'booked';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.loadq_parcel_cancel(uuid) from public, anon;
grant execute on function public.loadq_parcel_cancel(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Tablet: writers (and admins) look a code up, then link it to the seat they just created.
create or replace function public.loadq__may_take_parcels() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from drivers d where d.id = auth.uid() and d.is_admin)
      or exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid())
$$;
revoke all on function public.loadq__may_take_parcels() from public, anon, authenticated;

create or replace function public.loadq_parcel_booking_get(p_code text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
begin
  if not public.loadq__may_take_parcels() then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_code ~ '^[0-9]{4}$' then v_code := 'P' || v_code; end if;
  select * into b from loadq_parcel_bookings where replace(code, '-', '') = v_code and status = 'booked'
   order by created_at desc limit 1;
  if b.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'code', b.code, 'sender_name', b.sender_name, 'sender_phone', b.sender_phone,
    'sender_email', b.sender_email, 'from_zone_id', b.from_zone_id, 'to_zone_id', b.to_zone_id, 'to_address', b.to_address,
    'to_label', coalesce((select name from zones where id = b.to_zone_id), b.to_address),
    'recipient_name', b.recipient_name, 'recipient_phone', b.recipient_phone, 'recipient_email', b.recipient_email,
    'size', b.size, 'note', b.note, 'payer', b.payer, 'pay_method', b.pay_method, 'price_cents', b.price_cents,
    'price_source', b.price_source, 'created_at', b.created_at);
end $$;
revoke all on function public.loadq_parcel_booking_get(text) from public, anon;
grant execute on function public.loadq_parcel_booking_get(text) to authenticated;

-- Link: the booking's price is put on the seat (the price the client was shown in the app), the booking is marked dropped.
create or replace function public.loadq_parcel_booking_attach(p_code text, p_seat_ids uuid[])
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b record; n int;
begin
  if not public.loadq__may_take_parcels() then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into b from loadq_parcel_bookings where code = upper(btrim(p_code)) and status = 'booked' for update;
  if b.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update loadq_seats set fare_cents = b.price_cents, dropoff_note = coalesce(b.note, dropoff_note), updated_at = now()
   where id = any(p_seat_ids) and kind = 'parcel' and status = 'awaiting' and created_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'no_seat'); end if;
  update loadq_parcel_bookings set status = 'dropped', seat_id = p_seat_ids[1], dropped_at = now(), dropped_by = auth.uid(), updated_at = now()
   where id = b.id;
  return jsonb_build_object('ok', true, 'price_cents', b.price_cents, 'seats', n);
end $$;
revoke all on function public.loadq_parcel_booking_attach(text, uuid[]) from public, anon;
grant execute on function public.loadq_parcel_booking_attach(text, uuid[]) to authenticated;
