-- (1) Change the price when registering a client (Thomas, 2026-12-11: "i need a way to change price when registering a
--     customer"). Principal admin and admins. Set right after the seats are created and before the Interac text, so
--     the card, the receipt and the payout all use it; the tablet shows it on the screen the client accepts.
-- (2) Recall a driver after « Parti » (Thomas: "recall a driver back to the queue after they were marked departed, i could
--     choose to put them in loading or whatever position, they come back with their clients and clients could be moved
--     into another vehicle"). Principal admin. Undoes the departure: payout row and departure record removed (while
--     the driver has not been paid out), the 8-hour block lifted, the driver back at the chosen place, and his clients
--     back in his car — from there they can be moved like any client.

create or replace function public.loadq_seat_set_price(p_ids uuid[], p_cents int)
returns json language plpgsql security definer set search_path to 'public' as $$
declare n int; s record;
begin
  if not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  if p_cents is null or p_cents < 0 or p_cents > 100000 then return json_build_object('ok', false, 'error', 'bad_price'); end if;
  update public.loadq_seats set fare_cents = p_cents, updated_at = now() where id = any(p_ids) and status = 'awaiting';
  get diagnostics n = row_count;
  select * into s from public.loadq_seats where id = p_ids[1];
  perform public.loadq_log(s.zone_id, s.destination, 'seat_price', s.driver_id, null, null, null, n, false,
    concat_ws(' · ', s.passenger_name, (p_cents / 100.0)::numeric(10,2)::text || ' $', coalesce(s.group_ref, s.reference)));
  return json_build_object('ok', true, 'updated', n);
end $$;
revoke all on function public.loadq_seat_set_price(uuid[], int) from public, anon;
grant execute on function public.loadq_seat_set_price(uuid[], int) to authenticated;

create or replace function public.loadq_list_recall(p_entry_ref uuid, p_pos int default null, p_loading boolean default false)
returns json language plpgsql security definer set search_path to 'public' as $$
declare p public.loadq_payouts; v_veh uuid; r jsonb; v_new uuid; n int;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  select * into p from public.loadq_payouts where coalesce(entry_ref, entry_id) = p_entry_ref for update;
  if p.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if p.status <> 'due' or p.sent_at is not null then return json_build_object('ok', false, 'error', 'payout_sent'); end if;
  if exists (select 1 from public.queue_entries where driver_id = p.driver_id and status <> 'ended') then
    return json_build_object('ok', false, 'error', 'already_queued'); end if;

  -- the 8-hour « Parti » block goes
  update public.loadq_lot_parti set cancelled_at = now(), cancelled_by = auth.uid()
   where driver_id = p.driver_id and zone_id = p.zone_id and cancelled_at is null and until > now();

  -- back on the line (principal admin: anywhere, any number); « loading » = in front, loading now
  r := public.loadq_list_reinsert(p.driver_id, p.zone_id, p.destination, case when p_loading then 1 else p_pos end, null);
  if not coalesce((r->>'ok')::boolean, false) then return json_build_object('ok', false, 'error', coalesce(r->>'error', 'reinsert_failed'), 'detail', r); end if;
  select id, vehicle_id into v_new, v_veh from public.queue_entries
   where driver_id = p.driver_id and zone_id = p.zone_id and status <> 'ended' order by joined_at desc limit 1;

  -- his clients come back with him
  update public.loadq_seats set entry_id = v_new, entry_ref = v_new, updated_at = now()
   where entry_ref = p_entry_ref and status <> 'released';
  get diagnostics n = row_count;
  perform public.loadq_seat_sync_entry(v_new);

  -- the departure is undone: no payout, no « departed » record
  delete from public.loadq_payouts where id = p.id;
  delete from public.loading_history
   where driver_id = p.driver_id and end_reason = 'departed'
     and ended_at between p.departed_at - interval '2 minutes' and p.departed_at + interval '2 minutes';

  if p_loading then perform public.loadq_sync_loader(p.zone_id, p.destination, true); end if;
  perform public.loadq_log(p.zone_id, p.destination, 'recall', p.driver_id, null, null, (r->>'position')::int, n, false,
    'rappelé' || case when p_loading then ' en chargement' else '' end || ' · ' || n || ' client(s)');
  return json_build_object('ok', true, 'position', (r->>'position')::int, 'clients', n, 'driver', p.driver_name, 'entry_id', v_new);
end $$;
revoke all on function public.loadq_list_recall(uuid, int, boolean) from public, anon;
grant execute on function public.loadq_list_recall(uuid, int, boolean) to authenticated;
