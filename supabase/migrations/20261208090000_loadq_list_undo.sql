-- « Historique » with « Annuler » for the principal admin (Thomas, 2026-12-08: "as principal admin, i need a table
-- to undo any action ... all available actions" → "yes apply the fix and build the undo table").
--
-- Every sheet action is already in loadq_list_log (zone, destination, driver, other driver, from/to position,
-- seats, note). The undo is worked out from that record, by calling the same functions a writer would — so an
-- undo is itself logged, and can itself be undone. Principal admin only (loadq_sheet_is_lead).
--
-- Not undoable (records, not line changes): profile edits, documents, vehicles, the 14:00 update itself,
-- credits/refunds (money really moved — correct with a new payment), Ottawa label (the old value is not kept).

alter table public.loadq_list_log add column if not exists undone_at timestamptz;
alter table public.loadq_list_log add column if not exists undone_by uuid references public.drivers(id);

-- What « Annuler » does for each action; null = not undoable.
create or replace function public.loadq__undo_label(p_action text)
returns text language sql immutable as $$
  select case p_action
    when 'depart'       then 'Remettre dans la file à son numéro (lève les 8 h)'
    when 'parti'        then 'Remettre dans la file à son numéro (lève les 8 h)'
    when 'absent'       then 'Remettre dans la file à son numéro'
    when 'absent_1400'  then 'Remettre dans la file à son numéro'
    when 'too_far'      then 'Remettre dans la file à son numéro'
    when 'ottawa_20h'   then 'Remettre dans la file à son numéro'
    when 'delete'       then 'Remettre dans la file à son numéro'
    when 'ottawa_back'  then 'Le remettre à son ancien numéro'
    when 'move'         then 'Le remettre à son ancien numéro'
    when 'swap'         then 'Échanger de nouveau'
    when 'auto_arrival' then 'Le retirer de la file'
    when 'add'          then 'Le retirer de la file'
    when 'reinsert'     then 'Le retirer de la file'
    when 'urgence'      then 'Annuler l''urgence'
    when 'add_time'     then 'Retirer ce temps'
    when 'seat_paid'    then 'Remettre la place à « non payé »'
    when 'seat_unpaid'  then 'Remettre la place à « payé »'
    when 'seat_release' then 'Rendre la place au client'
    when 'seat_move'    then 'Remettre le client dans l''ancienne voiture'
    else null end
$$;

-- The day's actions on a line (Toronto day), newest first.
create or replace function public.loadq_list_undo_history(p_zone text, p_dest text default null, p_day date default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_day date := coalesce(p_day, (now() at time zone 'America/Toronto')::date);
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  return json_build_object('ok', true, 'day', v_day, 'rows', coalesce((
    select json_agg(json_build_object(
             'id', l.id, 'at', l.at, 'action', l.action, 'actor', l.actor_name, 'driver', l.driver_name,
             'other', l.other_driver_name, 'from_pos', l.from_pos, 'to_pos', l.to_pos, 'seats', l.seats,
             'note', l.note, 'destination', l.destination,
             'undo', public.loadq__undo_label(l.action), 'undone_at', l.undone_at,
             'undone_by', (select full_name from drivers where id = l.undone_by)) order by l.at desc)
      from loadq_list_log l
     where l.zone_id = p_zone
       and (p_dest is null or l.destination is null or l.destination = p_dest)
       and (l.at at time zone 'America/Toronto')::date = v_day), '[]'::json));
end $$;
revoke all on function public.loadq_list_undo_history(text, text, date) from public, anon;
grant execute on function public.loadq_list_undo_history(text, text, date) to authenticated;

create or replace function public.loadq_list_undo(p_log bigint)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare l public.loadq_list_log; e uuid; e2 uuid; s public.loadq_seats; ref text; res jsonb; n int; d text;
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  select * into l from loadq_list_log where id = p_log for update;
  if l.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if l.undone_at is not null then return jsonb_build_object('ok', false, 'error', 'already_undone'); end if;
  if public.loadq__undo_label(l.action) is null then return jsonb_build_object('ok', false, 'error', 'not_undoable'); end if;
  d := l.destination;

  -- the driver's (and the other driver's) current place on this lot
  select id into e from queue_entries where driver_id = l.driver_id and zone_id = l.zone_id and status <> 'ended' order by joined_at desc limit 1;
  if l.other_driver_id is not null then
    select id into e2 from queue_entries where driver_id = l.other_driver_id and zone_id = l.zone_id and status <> 'ended' order by joined_at desc limit 1;
  end if;
  ref := substring(coalesce(l.note, '') from 'LQ-[A-Z0-9]+');
  if l.action like 'seat_%' then
    select * into s from loadq_seats x
     where coalesce(x.group_ref, x.reference) = ref and (l.seats is null or x.seat_no = l.seats)
       and x.created_at <= l.at + interval '1 minute'
     order by x.created_at desc limit 1;
    if s.id is null then return jsonb_build_object('ok', false, 'error', 'seat_not_found'); end if;
  end if;

  if l.action in ('depart', 'parti') then
    -- a car that left with clients: its seats and money belong to that departure — correct those in « Départs »
    if exists (select 1 from loadq_payouts p
                 join loadq_seats x on x.entry_ref = coalesce(p.entry_ref, p.entry_id) and x.status <> 'released'
                where p.driver_id = l.driver_id and p.zone_id = l.zone_id
                  and p.departed_at between l.at - interval '2 minutes' and l.at + interval '2 minutes') then
      return jsonb_build_object('ok', false, 'error', 'left_with_clients'); end if;
    update loadq_lot_parti set cancelled_at = now(), cancelled_by = auth.uid()
     where driver_id = l.driver_id and zone_id = l.zone_id and cancelled_at is null and until > now();
    if e is not null then return jsonb_build_object('ok', false, 'error', 'already_queued'); end if;
    res := to_jsonb(public.loadq_list_reinsert(l.driver_id, l.zone_id, d, l.from_pos, null));
  elsif l.action in ('absent', 'absent_1400', 'too_far', 'ottawa_20h', 'delete') then
    if e is not null then return jsonb_build_object('ok', false, 'error', 'already_queued'); end if;
    res := to_jsonb(public.loadq_list_reinsert(l.driver_id, l.zone_id, d, l.from_pos, null));
  elsif l.action in ('move', 'ottawa_back') then
    if e is null then return jsonb_build_object('ok', false, 'error', 'not_on_line'); end if;
    res := to_jsonb(public.loadq_list_move(e, l.from_pos, null));
  elsif l.action = 'swap' then
    if e is null or e2 is null then return jsonb_build_object('ok', false, 'error', 'not_on_line'); end if;
    res := to_jsonb(public.loadq_list_swap(e, e2, null));
  elsif l.action in ('auto_arrival', 'add', 'reinsert') then
    if e is null then return jsonb_build_object('ok', false, 'error', 'not_on_line'); end if;
    res := to_jsonb(public.loadq_list_delete(e));
  elsif l.action = 'urgence' then
    if e is null then return jsonb_build_object('ok', false, 'error', 'not_on_line'); end if;
    res := to_jsonb(public.loadq_list_urgence_cancel(e));
  elsif l.action = 'add_time' then
    if e is null then return jsonb_build_object('ok', false, 'error', 'not_on_line'); end if;
    res := to_jsonb(public.loadq_list_add_time(e, -coalesce(l.seats, 0)));
  elsif l.action = 'seat_paid' then
    res := to_jsonb(public.loadq_seat_mark_unpaid(s.id));
  elsif l.action = 'seat_unpaid' then
    res := case when s.paid_to_driver
                then to_jsonb(public.loadq_seat_driver_collected(s.id, coalesce(s.pay_intent, 'cash')))
                else to_jsonb(public.loadq_seat_mark_paid(s.id, coalesce(s.pay_intent, 'interac'), null)) end;
  elsif l.action = 'seat_release' then
    if s.status <> 'released' then return jsonb_build_object('ok', false, 'error', 'not_released'); end if;
    if s.entry_id is null or not exists (select 1 from queue_entries q where q.id = s.entry_id and q.status <> 'ended') then
      return jsonb_build_object('ok', false, 'error', 'car_gone'); end if;
    if exists (select 1 from loadq_seats x where x.entry_id = s.entry_id and x.seat_no = s.seat_no and x.status <> 'released' and x.id <> s.id) then
      return jsonb_build_object('ok', false, 'error', 'seat_taken'); end if;
    update loadq_seats set status = 'awaiting', released_at = null, updated_at = now() where id = s.id;
    perform public.loadq_log(l.zone_id, d, 'seat_restore', l.driver_id, null, null, null, s.seat_no, false,
                             concat_ws(' · ', s.passenger_name, ref, 'annulation'));
    res := jsonb_build_object('ok', true);
  elsif l.action = 'seat_move' then
    if e2 is null then return jsonb_build_object('ok', false, 'error', 'old_car_gone'); end if;
    res := to_jsonb(public.loadq_seat_move(s.id, e2));
  end if;

  if not coalesce((res->>'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', coalesce(res->>'error', 'failed'), 'detail', res);
  end if;
  update loadq_list_log set undone_at = now(), undone_by = auth.uid() where id = p_log;
  return jsonb_build_object('ok', true, 'result', res);
end $$;
revoke all on function public.loadq_list_undo(bigint) from public, anon;
grant execute on function public.loadq_list_undo(bigint) to authenticated;
