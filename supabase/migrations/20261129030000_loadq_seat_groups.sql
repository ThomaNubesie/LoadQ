-- Several seats for one customer (2026-11-29, Thomas: "the number of seats should be a field so
-- we are not entering the number 2-3-4 times"). One name + phone + a count opens that many seats
-- together. They share a group reference (= the first seat's reference), so ONE Interac transfer
-- for the total pays them all; cash, card and release still work seat by seat.

alter table public.loadq_seats add column if not exists group_ref text;
create index if not exists loadq_seats_group_ref_idx on public.loadq_seats (group_ref) where status = 'awaiting';

-- Opens p_count seats starting at p_first (then the next free ones, wrapping round), all or none.
create or replace function public.loadq_seat_open_many(p_entry uuid, p_first int, p_count int,
  p_name text default null, p_phone text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_cap int; v_free int[]; v_pick int[]; n int; r json; ids uuid[] := '{}'; v_group text; v_total int := 0;
begin
  if not public.loadq_seat_may_manage(p_entry) then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if coalesce(p_count, 0) < 1 then return json_build_object('ok', false, 'error', 'bad_count'); end if;
  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0) into v_cap
    from queue_entries q left join vehicles v on v.id = q.vehicle_id where q.id = p_entry;
  if coalesce(v_cap, 0) = 0 then return json_build_object('ok', false, 'error', 'no_vehicle_on_entry'); end if;

  select array_agg(g order by (g < coalesce(p_first, 1)), g) into v_free
    from generate_series(1, v_cap) g
   where not exists (select 1 from loadq_seats s where s.entry_id = p_entry and s.seat_no = g and s.status <> 'released');
  if coalesce(array_length(v_free, 1), 0) < p_count then
    return json_build_object('ok', false, 'error', 'not_enough_seats', 'free', coalesce(array_length(v_free, 1), 0)); end if;
  v_pick := v_free[1:p_count];

  foreach n in array v_pick loop
    r := public.loadq_seat_open(p_entry, n, p_name, p_phone, 'point', null);
    if not coalesce((r->>'ok')::boolean, false) then
      raise exception 'seat_open_failed:%', coalesce(r->>'error', '?');   -- all or none
    end if;
    ids := ids || (r->>'id')::uuid;
    v_total := v_total + (r->>'fare_cents')::int;
    if v_group is null then v_group := r->>'reference'; end if;
  end loop;
  if p_count > 1 then
    update loadq_seats set group_ref = v_group where id = any(ids);
  end if;
  return json_build_object('ok', true, 'ids', to_json(ids), 'seat_nos', to_json(v_pick),
    'reference', v_group, 'total_cents', v_total, 'count', p_count);
exception when others then
  return json_build_object('ok', false, 'error', replace(sqlerrm, 'seat_open_failed:', ''));
end $$;
revoke all on function public.loadq_seat_open_many(uuid, int, int, text, text) from public, anon;
grant execute on function public.loadq_seat_open_many(uuid, int, int, text, text) to authenticated;

-- Interac matcher: a group reference pays every seat still owing in the group (amount = their
-- total); otherwise exactly as before, one seat.
create or replace function public.loadq_seat_match_interac(p_reference text, p_amount_cents integer default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s public.loadq_seats; v_ref text := upper(btrim(coalesce(p_reference,'')));
        g_n int; g_sum int; g_ids uuid[];
begin
  if v_ref = '' then return json_build_object('matched', false, 'reason', 'no_reference'); end if;

  select count(*), coalesce(sum(fare_cents), 0), array_agg(id) into g_n, g_sum, g_ids
    from loadq_seats where upper(group_ref) = v_ref and status = 'awaiting';
  if g_n > 0 then
    if p_amount_cents is not null and p_amount_cents <> g_sum then
      return json_build_object('matched', false, 'reason', 'amount_mismatch', 'expected_cents', g_sum,
        'received_cents', p_amount_cents, 'seats', g_n);
    end if;
    update loadq_seats set status = 'paid', method = 'interac', paid_at = now(), updated_at = now() where id = any(g_ids);
    return json_build_object('matched', true, 'kind', 'seat_group', 'seat_ids', to_json(g_ids), 'seats', g_n, 'amount_cents', g_sum);
  end if;

  select * into s from loadq_seats where upper(reference) = v_ref and status = 'awaiting';
  if s.id is null then
    if exists (select 1 from loadq_seats where (upper(reference) = v_ref or upper(group_ref) = v_ref) and status = 'paid') then
      return json_build_object('matched', true, 'already', true, 'kind', 'seat');
    end if;
    return json_build_object('matched', false, 'reason', 'no_such_seat');
  end if;
  if p_amount_cents is not null and p_amount_cents <> s.fare_cents then
    return json_build_object('matched', false, 'reason', 'amount_mismatch',
      'expected_cents', s.fare_cents, 'received_cents', p_amount_cents, 'seat_id', s.id);
  end if;
  update loadq_seats set status = 'paid', method = 'interac', paid_at = now(), updated_at = now() where id = s.id;
  return json_build_object('matched', true, 'kind', 'seat', 'seat_id', s.id, 'seat_no', s.seat_no,
                           'entry_id', s.entry_id, 'amount_cents', s.fare_cents);
end $function$;

-- Card data now carries the group: the seats still owing in it and their total.
create or replace function public.loadq_seat_card(p_seat uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'seat_id', s.id, 'seat_no', s.seat_no, 'status', s.status,
    'reference', coalesce(s.group_ref, s.reference),
    'fare_cents', case when s.group_ref is null then s.fare_cents
                  else (select sum(x.fare_cents) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'seat_nos', case when s.group_ref is null then jsonb_build_array(s.seat_no)
                else (select jsonb_agg(x.seat_no order by x.seat_no) from public.loadq_seats x where x.group_ref = s.group_ref and x.status = 'awaiting') end,
    'passenger', s.passenger_name, 'phone', s.passenger_phone,
    'driver', d.full_name, 'make', v.make, 'model', v.model, 'color', v.color, 'plate', v.plate,
    'origin', initcap(split_part(qe.zone_id, '-', 1)),
    'destination', coalesce(ds.name, initcap(qe.destination_region)))
  from public.loadq_seats s
  join public.queue_entries qe on qe.id = s.entry_id
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.destinations ds on ds.code = qe.destination_region
  where s.id = p_seat;
$$;
revoke all on function public.loadq_seat_card(uuid) from public, anon, authenticated;
grant execute on function public.loadq_seat_card(uuid) to service_role;
