-- 2026-12-24 (Thomas: "add surcharge to parcels"): the accessibility surcharge ($0.42) applies to parcels too.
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
    -- 2026-12-24 (Thomas: "add surcharge to parcels"): parcels keep the accessibility surcharge like passengers.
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

CREATE OR REPLACE FUNCTION public.loadq_parcel_booking_attach(p_code text, p_seat_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; n int;
begin
  if not public.loadq__may_take_parcels() then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into b from loadq_parcel_bookings where code = upper(btrim(p_code)) and status = 'booked' for update;
  if b.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update loadq_seats set fare_cents = b.price_cents + public.loadq__seat_tax_cents(b.price_cents) + public.loadq__pax_surcharge_cents(), tax_cents = public.loadq__seat_tax_cents(b.price_cents), surcharge_cents = public.loadq__pax_surcharge_cents(), dropoff_note = coalesce(b.note, dropoff_note), updated_at = now()
   where id = any(p_seat_ids) and kind = 'parcel' and status = 'awaiting' and created_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'no_seat'); end if;
  update loadq_parcel_bookings set status = 'dropped', seat_id = p_seat_ids[1], dropped_at = now(), dropped_by = auth.uid(), updated_at = now()
   where id = b.id;
  return jsonb_build_object('ok', true, 'price_cents', b.price_cents, 'seats', n);
end $function$;
