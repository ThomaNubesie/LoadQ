-- 2026-12-28 (Thomas: "on tablet I need a way to edit a seat entry — adding seats, removing seats,
-- changing price, seat number, etc."). Until now a seat could only be set up at registration and
-- released afterwards; correcting a name, a number or a price meant releasing and re-entering it.
--
-- loadq_seat_edit         — name / phone / email (the whole booking), seat number (swaps with the
--                           seat already there), price (lead/admin only, unpaid seats only — same
--                           rule and formula as loadq_seat_set_price).
-- loadq_seat_group_add    — adds N seats to the same booking: same client, same price, same
--                           payment method, same group reference, so one Interac transfer still
--                           covers the booking.
-- Removing a seat from a booking reuses loadq_seat_release (paid seats stay refund-only).

create or replace function public.loadq_seat_edit(
  p_seat uuid, p_name text default null, p_phone text default null, p_email text default null,
  p_seat_no int default null, p_cents int default null, p_whole_group boolean default true)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; ids uuid[]; v_cap int; v_other uuid; v_price json; n int := 0; v_changes text[] := '{}';
begin
  select * into s from public.loadq_seats where id = p_seat for update;
  if s.id is null or s.status = 'released' then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if public.loadq_seat_departed_locked(s.entry_id) then return json_build_object('ok', false, 'error', 'departed_over_3h'); end if;

  ids := case when p_whole_group then public.loadq__seat_group(p_seat) else array[p_seat] end;

  -- who: name / phone / email, for the whole booking
  if p_name is not null or p_phone is not null or p_email is not null then
    update public.loadq_seats set
      passenger_name  = case when p_name  is null then passenger_name  else nullif(btrim(p_name), '') end,
      passenger_phone = case when p_phone is null then passenger_phone else nullif(regexp_replace(p_phone, '[^0-9+]', '', 'g'), '') end,
      passenger_email = case when p_email is null then passenger_email else nullif(lower(btrim(p_email)), '') end,
      updated_at = now()
    where id = any(ids) and status <> 'released';
    v_changes := v_changes || 'client'::text;
  end if;

  -- where: seat number, this seat only; if another seat sits there, they swap
  if p_seat_no is not null and p_seat_no <> s.seat_no then
    select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0) into v_cap
      from public.queue_entries q left join public.vehicles v on v.id = q.vehicle_id where q.id = s.entry_id;
    if p_seat_no < 1 or p_seat_no > coalesce(v_cap, 0) then
      return json_build_object('ok', false, 'error', 'seat_out_of_range', 'capacity', v_cap); end if;
    select id into v_other from public.loadq_seats
     where entry_id = s.entry_id and seat_no = p_seat_no and status <> 'released' and id <> s.id limit 1;
    if v_other is not null then
      -- one seat per position is an immediate exclusion constraint: park this seat past the car's
      -- capacity (seat_no >= 1 is checked, so not 0) while the other one takes its old number
      update public.loadq_seats set seat_no = 1000 + v_cap, updated_at = now() where id = s.id;
      update public.loadq_seats set seat_no = s.seat_no, updated_at = now() where id = v_other;
    end if;
    update public.loadq_seats set seat_no = p_seat_no, updated_at = now() where id = s.id;
    v_changes := v_changes || ('n° '::text || s.seat_no || ' → ' || p_seat_no || case when v_other is not null then ' (échange)' else '' end);
  end if;

  -- how much: the rate before tax, unpaid seats, lead/admin (loadq_seat_set_price checks and logs)
  if p_cents is not null then
    v_price := public.loadq_seat_set_price(ids, p_cents);
    if not coalesce((v_price->>'ok')::boolean, false) then return v_price; end if;
    n := (v_price->>'updated')::int;
    v_changes := v_changes || ('prix '::text || to_char(p_cents / 100.0, 'FM999990.00') || ' $');
  end if;

  if array_length(v_changes, 1) > 0 then
    perform public.loadq_log(s.zone_id, s.destination, 'seat_edit', s.driver_id, null, null, null, array_length(ids, 1), false,
      concat_ws(' · ', coalesce(p_name, s.passenger_name), array_to_string(v_changes, ', '), coalesce(s.group_ref, s.reference)));
  end if;
  return json_build_object('ok', true, 'changed', to_json(v_changes), 'priced', n,
    'paid_skipped', case when p_cents is null then 0 else
      (select count(*) from public.loadq_seats x where x.id = any(ids) and x.status = 'paid') end);
end $$;

create or replace function public.loadq_seat_group_add(p_seat uuid, p_count int default 1)
returns json language plpgsql security definer set search_path to 'public' as $$
declare s public.loadq_seats; v_cap int; v_free int[]; n int; r json; v_group text; ids uuid[] := '{}';
begin
  select * into s from public.loadq_seats where id = p_seat for update;
  if s.id is null or s.status = 'released' or s.entry_id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if public.loadq_seat_departed_locked(s.entry_id) then return json_build_object('ok', false, 'error', 'departed_over_3h'); end if;
  if coalesce(p_count, 0) < 1 or p_count > 6 then return json_build_object('ok', false, 'error', 'bad_count'); end if;

  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0) into v_cap
    from public.queue_entries q left join public.vehicles v on v.id = q.vehicle_id where q.id = s.entry_id;
  select array_agg(g order by g) into v_free from generate_series(1, coalesce(v_cap, 0)) g
   where not exists (select 1 from public.loadq_seats x where x.entry_id = s.entry_id and x.seat_no = g and x.status <> 'released');
  if coalesce(array_length(v_free, 1), 0) < p_count then
    return json_build_object('ok', false, 'error', 'not_enough_seats', 'free', coalesce(array_length(v_free, 1), 0)); end if;

  v_group := coalesce(s.group_ref, s.reference);
  update public.loadq_seats set group_ref = v_group where id = s.id and group_ref is null;

  foreach n in array v_free[1:p_count] loop
    r := public.loadq_seat_open(s.entry_id, n, s.passenger_name, s.passenger_phone, coalesce(s.channel, 'point'), null);
    if not coalesce((r->>'ok')::boolean, false) then raise exception 'seat_open_failed:%', coalesce(r->>'error', '?'); end if;
    -- same booking: same price (even a custom one), same payment plan, same accepted disclosure
    update public.loadq_seats x set group_ref = v_group, fare_cents = s.fare_cents, tax_cents = s.tax_cents,
           surcharge_cents = s.surcharge_cents, passenger_email = s.passenger_email, pay_intent = s.pay_intent,
           kind = s.kind, recipient_name = s.recipient_name, recipient_phone = s.recipient_phone,
           recipient_email = s.recipient_email, dropoff_note = s.dropoff_note,
           parcel_dropoff_zone = s.parcel_dropoff_zone, parcel_dropoff_address = s.parcel_dropoff_address,
           parcel_payer = s.parcel_payer, disclosed = s.disclosed, accepted_at = s.accepted_at, updated_at = now()
     where x.id = (r->>'id')::uuid;
    ids := ids || (r->>'id')::uuid;
  end loop;
  perform public.loadq_seat_sync_entry(s.entry_id);
  perform public.loadq_log(s.zone_id, s.destination, 'seat_add', s.driver_id, null, null, null, p_count, false,
    concat_ws(' · ', s.passenger_name, '+' || p_count || ' place(s)', v_group));
  return json_build_object('ok', true, 'ids', to_json(ids), 'seat_nos', to_json(v_free[1:p_count]), 'reference', v_group,
    'booking_total_cents', (select sum(fare_cents) from public.loadq_seats where group_ref = v_group and status <> 'released'));
exception when others then
  return json_build_object('ok', false, 'error', replace(sqlerrm, 'seat_open_failed:', ''));
end $$;

revoke all on function public.loadq_seat_edit(uuid, text, text, text, int, int, boolean) from public, anon;
revoke all on function public.loadq_seat_group_add(uuid, int) from public, anon;
grant execute on function public.loadq_seat_edit(uuid, text, text, text, int, int, boolean) to authenticated;
grant execute on function public.loadq_seat_group_add(uuid, int) to authenticated;
