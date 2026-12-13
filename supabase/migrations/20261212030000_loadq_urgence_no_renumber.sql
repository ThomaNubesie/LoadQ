-- Urgence without renumbering (Thomas, 2026-12-12: "two urgency has been perturbing the list ranking … people in line
-- need to maintain their number till there is the 2pm update"; option « U »). See the comments in each function.
CREATE OR REPLACE FUNCTION public.loadq_list_urgence(p_zone text, p_dest text, p_driver uuid, p_pos integer DEFAULT NULL::integer, p_note text DEFAULT NULL::text, p_vehicle uuid DEFAULT NULL::uuid)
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

  update public.queue_entries set seat_cap = 3, urgence_id = v_log where id = v_id;
  perform public.loadq_seat_sync_entry(v_id);
  -- a person decided this, so the line may move even in a manual zone
  perform public.loadq_sync_loader(p_zone, p_dest, true);

  return jsonb_build_object('ok',true,'entry_id',v_id,'driver',v_name,
    'from',v_from,'to',v_to,'behind_loading_car', v_loader_id is not null,
    'allowance', public.loadq_urgence_allowance(p_driver));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_list_urgence_cancel(p_entry uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_log uuid; v_name text; q record; v_back int;
begin
  if not public.loadq_can_grant_urgence() then
    return jsonb_build_object('ok',false,'error','not_an_urgence_granter'); end if;
  select qe.urgence_id, d.full_name into v_log, v_name
    from public.queue_entries qe join public.drivers d on d.id = qe.driver_id where qe.id = p_entry;
  if v_log is null then return jsonb_build_object('ok',false,'error','no_urgence'); end if;
  update public.loadq_urgence set cancelled_at = now(), cancelled_by = auth.uid() where id = v_log;
  -- 2026-12-12: an urgence car (position below 1) goes back to its own number if it is still free, else to the end
  select * into q from public.queue_entries where id = p_entry;
  if q.position <= 0 then
    select u.from_position into v_back from public.loadq_urgence u where u.id = v_log;
    if v_back is null or exists (select 1 from public.queue_entries x where x.zone_id = q.zone_id
         and x.destination_region is not distinct from q.destination_region and x.status <> 'ended' and x.position = v_back) then
      select coalesce(max(position), 0) + 1 into v_back from public.queue_entries x
       where x.zone_id = q.zone_id and x.destination_region is not distinct from q.destination_region and x.status <> 'ended';
    end if;
    update public.queue_entries set position = v_back where id = p_entry;
  end if;
  update public.queue_entries set seat_cap = null, urgence_id = null where id = p_entry;
  perform public.loadq_seat_sync_entry(p_entry);
  return jsonb_build_object('ok',true,'driver',v_name);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sync_loader(p_zone text, p_dest text, p_force boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare front_id uuid; front_status text; mins int; v_manual boolean;
begin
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
  order by position asc
  limit 1;

  if front_id is null then return; end if;
  if front_status = 'loading' then return; end if;   -- already loading; leave its clock alone

  update public.queue_entries
     set status = 'waiting', load_start_at = null, load_deadline = null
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
