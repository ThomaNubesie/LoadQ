-- Tablet (Thomas, 2026-12-20): "put someone on urgency and decide when their loading starts", "designate who is
-- loading", "Dolly's urgency should be on hold".
--   * queue_entries.urgence_hold / urgence_start_at — an urgence car is skipped by loadq_sync_loader while on hold or
--     before its start time; a cron starts it on time (still behind a car loading with passengers, as before).
--   * queue_entries.loading_pinned — loadq_list_set_loading makes any car the loading one; the automatic loader then
--     leaves the line alone until that car stops loading (departs, ends, is moved back).
alter table public.queue_entries add column if not exists urgence_hold boolean not null default false;
alter table public.queue_entries add column if not exists urgence_start_at timestamptz;
alter table public.queue_entries add column if not exists loading_pinned boolean not null default false;

CREATE OR REPLACE FUNCTION public.loadq_sync_loader(p_zone text, p_dest text, p_force boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare front_id uuid; front_status text; mins int; v_manual boolean;
begin
  -- 2026-12-20 (Thomas): a car a person designated as loading keeps loading until it leaves the loading state.
  if exists (select 1 from public.queue_entries p where p.zone_id = p_zone and p.destination_region is not distinct from p_dest
               and p.status = 'loading' and coalesce(p.loading_pinned, false)) then return; end if;
  select coalesce(manual_promotion,false) into v_manual from public.zones where id = p_zone;
  -- In a manual zone the line only moves when a person says so.
  if coalesce(v_manual,false) and not coalesce(p_force,false) then return; end if;

  select id, status, coalesce(load_minutes_override, 180)
    into front_id, front_status, mins
  from public.queue_entries
  where zone_id = p_zone and (destination_region is not distinct from p_dest)
    and status in ('loading','waiting','standby')
    -- 2026-12-12: an urgence car (position below 1) waits behind a car that is loading with passengers
    and not (position <= 0 and urgence_id is not null and exists (
          select 1 from public.queue_entries l where l.zone_id = p_zone and l.destination_region is not distinct from p_dest
             and l.status = 'loading' and (coalesce(l.seats_boarded,0) > 0 or coalesce(l.seats_locked,0) > 0)))
    -- 2026-12-20 (Thomas): an urgence on hold, or whose start time has not come, does not load yet
    and not (urgence_id is not null and position <= 0
             and (coalesce(urgence_hold, false) or (urgence_start_at is not null and urgence_start_at > now())))
  order by position asc
  limit 1;

  if front_id is null then return; end if;
  if front_status = 'loading' then return; end if;   -- already loading; leave its clock alone

  update public.queue_entries
     set status = 'waiting', load_start_at = null, load_deadline = null, loading_pinned = false
   where zone_id = p_zone and (destination_region is not distinct from p_dest)
     and status = 'loading' and id <> front_id;

  update public.queue_entries
     set status = 'loading', load_start_at = now(),
         load_deadline = now() + make_interval(mins => mins),
         expiry_stage = 0, expiry_msg_at = null
   where id = front_id;
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet(p_zone text, p_dest text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x order by pos), '[]'::jsonb) from (
    select (case when qe.status = 'loading' then -100000 else qe.position end) as pos,   -- the loading car on top, then U1, U2, then 1, 2…
      jsonb_build_object(
        'entry_id', qe.id, 'position', qe.position, 'status', qe.status,
        'driver_id', d.id, 'name', d.full_name,
        'verified', coalesce(d.verified,false), 'subscription', d.subscription_status,
        'vehicle_id', v.id, 'make', v.make, 'model', v.model, 'color', v.color,
        'seats', v.seats, 'plate', v.plate,
        -- what the app calls capacity: passenger seats, driver excluded
        'capacity', greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - 1, 0),
        'urgence', qe.urgence_id is not null,
        'urgence_hold', coalesce(qe.urgence_hold, false), 'urgence_start_at', qe.urgence_start_at,
        'loading_pinned', coalesce(qe.loading_pinned, false),
        'car', case when v.id is null then null else concat_ws(' ', v.make, v.model) end,
        'placeholder_plate', coalesce(v.plate,'') like '%-TEMP' or coalesce(v.plate,'') = 'HHHHH',
        'seats_boarded', coalesce(qe.seats_boarded,0),
        'seats_locked', coalesce(qe.seats_locked,0),
        'seat_states', public.loadq_seat_map(qe.seat_states, qe.seats_boarded,
                                             qe.seats_locked, greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)),
        -- Confirmed claims in confirmation order — the same order the app maps
        -- them onto locked seats — so the tablet can name who reserved.
        'reserved_by', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'claim_id', sc.id, 'passenger_id', p.id, 'name', p.full_name,
                   'phone', p.phone, 'confirmed_at', sc.confirmed_at)
                 order by sc.confirmed_at)
          from public.seat_claims sc
          left join public.passengers p on p.id = sc.passenger_id
          where sc.queue_entry_id = qe.id and sc.status = 'confirmed'), '[]'::jsonb),
        'claims_pending', (
          select count(*) from public.seat_claims sc
          where sc.queue_entry_id = qe.id and sc.status = 'pending'),
        'load_start_at', qe.load_start_at, 'load_deadline', qe.load_deadline,
        'joined_at', qe.joined_at,
        'paused_at', qe.paused_at, 'pause_until', qe.pause_until, 'pause_reason', qe.pause_reason,
        'pause_label_fr', (select r.label_fr from public.loadq_pause_reason r where r.code = qe.pause_reason),
        'paused_by_name', (select w.full_name from public.drivers w where w.id = qe.paused_by),
        'overdue', qe.pause_until is not null and qe.pause_until < now(),
        'added_by', qe.added_by,
        'added_by_name', (select w.full_name from public.drivers w where w.id = qe.added_by),
        'self_joined', qe.added_by is null,
        'return_zone', (select z.zone_id from public.loadq_return_zone z where z.driver_id = d.id)
      ) as x
    from public.queue_entries qe
    join public.drivers d on d.id = qe.driver_id
    left join public.vehicles v on v.id = qe.vehicle_id
    where qe.zone_id = p_zone
      and coalesce(qe.destination_region,'') = coalesce(p_dest,'')
      and qe.status <> 'ended'
  ) s;
$function$;

drop function if exists public.loadq_list_urgence(text, text, uuid, integer, text, uuid);
CREATE OR REPLACE FUNCTION public.loadq_list_urgence(p_zone text, p_dest text, p_driver uuid, p_pos integer DEFAULT NULL::integer, p_note text DEFAULT NULL::text, p_vehicle uuid DEFAULT NULL::uuid, p_start_at timestamptz DEFAULT NULL::timestamptz, p_hold boolean DEFAULT false)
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
  update public.queue_entries set position = v_to where id = v_id;

  v_note := nullif(btrim(coalesce(p_note,'')), '');
  insert into public.loadq_urgence (driver_id, entry_id, zone_id, destination_region,
                                    from_position, to_position, granted_by, note)
  values (p_driver, v_id, p_zone, p_dest, v_from, v_to, auth.uid(), v_note)
  returning id into v_log;

  -- 2026-12-20 (Thomas): the granter decides when the urgence starts loading — now, at a time, or on hold.
  update public.queue_entries set seat_cap = 3, urgence_id = v_log,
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

revoke all on function public.loadq_list_urgence(text, text, uuid, integer, text, uuid, timestamptz, boolean) from public, anon;
grant execute on function public.loadq_list_urgence(text, text, uuid, integer, text, uuid, timestamptz, boolean) to authenticated;

-- Change an urgence's start: now (p_hold false, p_start_at null), at a time, or on hold.
create or replace function public.loadq_list_urgence_schedule(p_entry uuid, p_start_at timestamptz default null, p_hold boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if not (public.loadq_can_grant_urgence() or public.loadq_sheet_is_lead() or public.loadq_is_admin()) then
    return jsonb_build_object('ok', false, 'error', 'not_an_urgence_granter'); end if;
  select q.*, d.full_name into e from public.queue_entries q join public.drivers d on d.id = q.driver_id where q.id = p_entry;
  if e.id is null or e.urgence_id is null then return jsonb_build_object('ok', false, 'error', 'no_urgence'); end if;
  update public.queue_entries
     set urgence_hold = coalesce(p_hold, false),
         urgence_start_at = case when p_start_at is not null and p_start_at > now() then p_start_at end,
         -- held or later: stop loading now if it was (passengers stay on their seats)
         status = case when status = 'loading' and (coalesce(p_hold, false) or p_start_at > now()) then 'waiting' else status end,
         load_start_at = case when status = 'loading' and (coalesce(p_hold, false) or p_start_at > now()) then null else load_start_at end,
         load_deadline = case when status = 'loading' and (coalesce(p_hold, false) or p_start_at > now()) then null else load_deadline end,
         loading_pinned = case when coalesce(p_hold, false) or p_start_at > now() then false else loading_pinned end
   where id = p_entry;
  perform public.loadq_log(e.zone_id, e.destination_region, 'urgence_schedule', e.driver_id, null, e.position, e.position, null, false,
    case when p_hold then 'en attente' when p_start_at > now() then 'début ' || to_char(p_start_at at time zone 'America/Toronto', 'HH24:MI') else 'maintenant' end);
  perform public.loadq_sync_loader(e.zone_id, e.destination_region, true);
  return jsonb_build_object('ok', true, 'driver', e.full_name, 'hold', coalesce(p_hold, false),
    'start_at', case when p_start_at > now() then p_start_at end,
    'status', (select status from public.queue_entries where id = p_entry));
end $$;
revoke all on function public.loadq_list_urgence_schedule(uuid, timestamptz, boolean) from public, anon;
grant execute on function public.loadq_list_urgence_schedule(uuid, timestamptz, boolean) to authenticated;

-- Designate the loading car.
create or replace function public.loadq_list_set_loading(p_entry uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare e record; v_prev text; mins int;
begin
  if not (public.loadq_can_grant_urgence() or public.loadq_sheet_is_lead() or public.loadq_is_admin()) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select q.*, d.full_name into e from public.queue_entries q join public.drivers d on d.id = q.driver_id where q.id = p_entry;
  if e.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if e.status not in ('waiting', 'standby', 'loading') then return jsonb_build_object('ok', false, 'error', 'not_on_line', 'status', e.status); end if;
  select string_agg(d.full_name, ', ') into v_prev from public.queue_entries q join public.drivers d on d.id = q.driver_id
   where q.zone_id = e.zone_id and q.destination_region is not distinct from e.destination_region and q.status = 'loading' and q.id <> p_entry;
  update public.queue_entries set status = 'waiting', load_start_at = null, load_deadline = null, loading_pinned = false
   where zone_id = e.zone_id and destination_region is not distinct from e.destination_region and status = 'loading' and id <> p_entry;
  mins := coalesce(e.load_minutes_override, 180);
  update public.queue_entries
     set status = 'loading', loading_pinned = true, urgence_hold = false, urgence_start_at = null,
         load_start_at = case when e.status = 'loading' then load_start_at else now() end,
         load_deadline = case when e.status = 'loading' then load_deadline else now() + make_interval(mins => mins) end,
         expiry_stage = 0, expiry_msg_at = null
   where id = p_entry;
  perform public.loadq_log(e.zone_id, e.destination_region, 'set_loading', e.driver_id, null, e.position, e.position, null, false,
    coalesce('avant : ' || v_prev, 'aucun autre en chargement'));
  return jsonb_build_object('ok', true, 'driver', e.full_name, 'previous', v_prev);
end $$;
revoke all on function public.loadq_list_set_loading(uuid) from public, anon;
grant execute on function public.loadq_list_set_loading(uuid) to authenticated;

-- Start scheduled urgences on time (every minute).
create or replace function public.loadq_urgence_start_due()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0;
begin
  for r in select distinct zone_id, destination_region from public.queue_entries
            where urgence_id is not null and position <= 0 and status = 'waiting' and not urgence_hold
              and urgence_start_at is not null and urgence_start_at <= now()
  loop
    perform public.loadq_sync_loader(r.zone_id, r.destination_region, true);
    n := n + 1;
  end loop;
  -- a start time that has passed is spent: the car is now simply an urgence in line
  update public.queue_entries set urgence_start_at = null
   where urgence_start_at is not null and urgence_start_at <= now() - interval '1 minute';
  return n;
end $$;
revoke all on function public.loadq_urgence_start_due() from public, anon, authenticated;

select cron.schedule('loadq-urgence-start-due', '* * * * *', 'select public.loadq_urgence_start_due();');
