-- 2026-12-22 (Thomas: "i gave symplice urgency and it added every following entry with urgency").
-- Cause: an urgence car sits at a position below 1 (U1 = -99). Every path that adds a driver takes max(position)+1,
-- so when the urgence car was the only one on the line the next drivers got -98, -97… and the tablet / driver app
-- (which read position <= 0 as « U ») showed them all as urgences.
-- Fix: (1) a guard trigger — a car that is not an urgence can never hold a position below 1; it goes to the back of
-- the real line (highest positive position + 1). (2) loadq_list_urgence sets position and urgence_id together.
-- (3) renumber the five drivers hit this morning at Ottawa (Universal Grocery → Montréal), keeping their order.
create or replace function public.loadq_guard_nonurgence_position() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_max int;
begin
  if new.position is not null and new.position <= 0 and new.urgence_id is null and new.status <> 'ended' then
    select coalesce(max(position) filter (where position > 0 and position < 1000000), 0) into v_max
      from public.queue_entries
     where zone_id = new.zone_id and destination_region is not distinct from new.destination_region
       and status <> 'ended' and id <> new.id;
    new.position := v_max + 1;
  end if;
  return new;
end $$;
drop trigger if exists loadq_guard_nonurgence_position on public.queue_entries;
create trigger loadq_guard_nonurgence_position before insert or update on public.queue_entries
  for each row execute function public.loadq_guard_nonurgence_position();

CREATE OR REPLACE FUNCTION public.loadq_list_urgence(p_zone text, p_dest text, p_driver uuid, p_pos integer DEFAULT NULL::integer, p_note text DEFAULT NULL::text, p_vehicle uuid DEFAULT NULL::uuid, p_start_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_hold boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_allow jsonb; v_entry record; v_id uuid; v_vehicle uuid; v_from int;
  v_loader_id uuid; v_ids uuid[]; v_n int; v_np int; v_min int; v_pos int; v_i int;
  v_paused int[]; v_log uuid; v_to int; v_name text; v_note text;
begin
  if not public.loadq_can_grant_urgence() then
    return jsonb_build_object('ok',false,'error','not_an_urgence_granter'); end if;

  -- one grant at a time per driver, so two taps cannot both pass the limit check
  perform pg_advisory_xact_lock(hashtext('loadq_urgence:' || p_driver::text));

  v_allow := public.loadq_urgence_allowance(p_driver);
  if not (v_allow->>'ok')::boolean then
    return jsonb_build_object('ok',false,'error','urgence_limit','allowance',v_allow); end if;

  select full_name into v_name from public.drivers where id = p_driver;
  if v_name is null then return jsonb_build_object('ok',false,'error','driver_not_found'); end if;

  select qe.* into v_entry from public.queue_entries qe
   where qe.driver_id = p_driver and qe.status <> 'ended' limit 1;

  if found then
    if v_entry.zone_id <> p_zone or v_entry.destination_region is distinct from p_dest then
      return jsonb_build_object('ok',false,'error','on_other_line','zone',v_entry.zone_id,'dest',v_entry.destination_region); end if;
    if v_entry.status = 'paused' then
      return jsonb_build_object('ok',false,'error','paused'); end if;
    if v_entry.status not in ('waiting','loading','standby') then
      return jsonb_build_object('ok',false,'error','not_on_line','status',v_entry.status); end if;
    if v_entry.urgence_id is not null then
      return jsonb_build_object('ok',false,'error','already_urgence'); end if;
    if greatest(coalesce(v_entry.seats_boarded,0), coalesce(v_entry.seats_locked,0)) > 3 then
      return jsonb_build_object('ok',false,'error','more_than_3_aboard',
        'seats_boarded',v_entry.seats_boarded,'seats_locked',v_entry.seats_locked); end if;
    v_id := v_entry.id; v_from := v_entry.position;
  else
    -- not on the line yet: put them on it, then move them
    v_vehicle := coalesce(p_vehicle,
      (select dv.vehicle_id from public.loadq_driver_default_vehicle dv where dv.driver_id = p_driver),
      (select v.id from public.vehicles v where v.driver_id = p_driver and v.is_active order by v.created_at limit 1));
    if v_vehicle is null then return jsonb_build_object('ok',false,'error','no_active_vehicle'); end if;
    insert into public.queue_entries (zone_id, driver_id, vehicle_id, position, status,
                                      destination_region, seats_boarded, seats_locked, seat_states,
                                      joined_at, added_by)
    values (p_zone, p_driver, v_vehicle,
            (select coalesce(max(position),0) + 1 from public.queue_entries
              where zone_id = p_zone and destination_region is not distinct from p_dest and status <> 'ended'),
            'waiting', p_dest, 0, 0, '[]'::jsonb, now(), auth.uid())
    returning id into v_id;
    v_from := null;
  end if;

  -- 2026-12-12 (Thomas): an urgence no longer renumbers the line — everyone keeps his number until the 14:00 update.
  -- The urgence car goes in front with a position below 1 (shown « U1 », « U2 » in grant order). It still never jumps
  -- ahead of a car loading with passengers: loadq_sync_loader skips urgence cars while such a car is loading.
  select qe.id into v_loader_id from public.queue_entries qe
   where qe.zone_id = p_zone and qe.destination_region is not distinct from p_dest
     and qe.status = 'loading' and qe.id <> v_id
     and (coalesce(qe.seats_boarded,0) > 0 or coalesce(qe.seats_locked,0) > 0)
   limit 1;
  select coalesce(max(position) filter (where position <= 0), -100) + 1 into v_to from public.queue_entries
   where zone_id = p_zone and destination_region is not distinct from p_dest and status <> 'ended' and id <> v_id;

  v_note := nullif(btrim(coalesce(p_note,'')), '');
  insert into public.loadq_urgence (driver_id, entry_id, zone_id, destination_region,
                                    from_position, to_position, granted_by, note)
  values (p_driver, v_id, p_zone, p_dest, v_from, v_to, auth.uid(), v_note)
  returning id into v_log;

  -- 2026-12-20 (Thomas): the granter decides when the urgence starts loading — now, at a time, or on hold.
  -- 2026-12-22: position and urgence_id are set in ONE update, so the guard trigger below never sees a car
  -- below 1 without its urgence (it would send it to the back of the line).
  update public.queue_entries set position = v_to, seat_cap = 3, urgence_id = v_log,
         urgence_start_at = case when p_start_at is not null and p_start_at > now() then p_start_at end,
         urgence_hold = coalesce(p_hold, false)
   where id = v_id;
  perform public.loadq_seat_sync_entry(v_id);
  -- a person decided this, so the line may move even in a manual zone
  perform public.loadq_sync_loader(p_zone, p_dest, true);

  return jsonb_build_object('ok',true,'entry_id',v_id,'driver',v_name,
    'from',v_from,'to',v_to,'behind_loading_car', v_loader_id is not null,
    'hold', coalesce(p_hold,false), 'start_at', case when p_start_at > now() then p_start_at end,
    'allowance', public.loadq_urgence_allowance(p_driver));
end $function$;

-- (3) this morning's casualties: non-urgence cars below 1 → 1, 2, 3… in their current order, per line.
with bad as (
  select id, row_number() over (partition by zone_id, destination_region order by position) rn,
         (select coalesce(max(x.position) filter (where x.position > 0 and x.position < 1000000), 0)
            from public.queue_entries x where x.zone_id = q.zone_id
             and x.destination_region is not distinct from q.destination_region and x.status <> 'ended') base
    from public.queue_entries q
   where q.status <> 'ended' and q.position <= 0 and q.urgence_id is null)
update public.queue_entries q set position = bad.base + bad.rn from bad where q.id = bad.id;
