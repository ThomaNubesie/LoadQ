-- Raffle, Mon 2026-12-07 (Thomas): "raffle numbers today leo 2, harold 3, marius 5 dolly 1. i also need
-- to enter code to get 4."
--   * Numbers promised for today (given only at the draw, after the code — see 20261206040000).
--   * Permanent numbers (Thomas #4) are no longer assigned at the seal: held out of the hat for a holder
--     who is registered (auto check-in still registers him), and given at the draw after the code.

create or replace function public.loadq__raffle_held(p_round uuid)
returns int[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct n), '{}') from (
    select e.assigned_number n from loadq_raffle_entry e
     where e.round_id = p_round and e.assigned_number is not null and e.seal_assigned
    union
    select p.number from loadq_raffle_round r
      join loadq_raffle_promised p on p.zone_id = r.zone_id and p.on_date = r.service_date
      join loadq_raffle_entry e on e.round_id = r.id and e.driver_id = p.driver_id
     where r.id = p_round and (r.sealed_at is null or e.checked_in_at <= r.sealed_at)
    union
    select f.number from loadq_raffle_round r
      join loadq_raffle_fixed_number f on f.zone_id = r.zone_id
      join loadq_raffle_entry e on e.round_id = r.id and e.driver_id = f.driver_id
     where r.id = p_round and (r.sealed_at is null or e.checked_in_at <= r.sealed_at)) x
$$;
revoke all on function public.loadq__raffle_held(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.loadq_raffle_tick(p_round uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.loadq_raffle_round; test boolean; res uuid; e public.loadq_raffle_entry;
begin
  select * into r from public.loadq_raffle_round where id = p_round for update;
  if not found or r.status <> 'open' then return; end if;
  test := coalesce((select test_mode from public.loadq_raffle_config where zone_id = r.zone_id), true);
  -- The hat is sealed when check-in closes OR when the draw opens, whichever is first:
  -- with check-in running past the draw opening (05:00-06:45 vs draw 06:02), the hat
  -- is whoever registered by 06:02 and later registrants are numbered after it.
  if r.hat_size is null and r.checkin_closes_at is not null
     and now() >= least(r.checkin_closes_at, coalesce(r.draw_opens_at, r.checkin_closes_at)) then
    -- Permanent-number holders with auto_checkin are checked in here if they have not tapped
    -- (the app refuses to send a check-in without a GPS fix, so "from anywhere" needed this).
    -- Before the hat is counted, so they are in it like everyone else.
    insert into public.loadq_raffle_entry(round_id, driver_id, vehicle_id, raffle_key, device_id,
          geo_ok, code_ok, status)
    select r.id, f.driver_id,
           (select v.id from public.vehicles v where v.driver_id = f.driver_id and v.is_active order by v.id limit 1),
           encode(extensions.digest(r.seed_reveal || f.driver_id::text, 'sha256'), 'hex'),
           null, false, false, 'checked_in'
      from public.loadq_raffle_fixed_number f
     where f.zone_id = r.zone_id and f.auto_checkin
       and exists (select 1 from public.vehicles v where v.driver_id = f.driver_id and v.is_active)
       and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.driver_id = f.driver_id)
    on conflict do nothing;
    update public.loadq_raffle_round
       set hat_size = (select count(*) from public.loadq_raffle_entry where round_id = r.id), sealed_at = now()
     where id = r.id;
    -- 2026-12-07 (Thomas: "i also need to enter code to get 4"): a permanent number is no longer
    -- handed out at the seal. It is held out of the hat (loadq__raffle_held) and given at the draw,
    -- after the code and the tap on "Tirer mon numéro", like a number promised for the day.
    res := public.loadq_raffle_reserved_driver(r.zone_id, r.service_date);
    if res is not null then
      update public.loadq_raffle_entry
         set assigned_number = 1, drawn_at = now(), code_ok = true, status = 'drawn', seal_assigned = true
       where round_id = r.id and driver_id = res and assigned_number is null
         and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = 1);
    end if;
  end if;
  if r.line_cleared_at is null and r.draw_opens_at is not null and now() >= r.draw_opens_at then
    if not test then
      delete from public.queue_entries
       where zone_id = r.zone_id and status <> 'ended'
         and destination_region is not distinct from r.destination_region;
      -- Everyone numbered before the draw (reserved #1, permanent numbers) goes on the line now.
      for e in select * from public.loadq_raffle_entry
                where round_id = r.id and assigned_number is not null order by assigned_number loop
        perform set_config('loadq.raffle_insert', '1', true);
        insert into public.queue_entries(zone_id, driver_id, vehicle_id, position, status,
              destination_region, seats_boarded, seats_locked, seat_states, joined_at)
        values (r.zone_id, e.driver_id, e.vehicle_id, e.assigned_number, 'waiting', r.destination_region, 0, 0, '[]'::jsonb, now());
      end loop;
    end if;
    update public.loadq_raffle_round set line_cleared_at = now() where id = r.id;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.loadq__raffle_enter_core(p_zone text, p_lat double precision, p_lng double precision, p_accuracy double precision, p_code text, p_device text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$

declare geo jsonb; uid uuid := auth.uid(); c public.loadq_raffle_config; r public.loadq_raffle_round;
        veh record; dist double precision; k text; rid uuid; new_id uuid; ticket int; phase text;
        mine public.loadq_raffle_entry; admin boolean; svc date; opens timestamptz;
        fx_num int; fx_any boolean; late_no int;
begin
  if uid is null then return jsonb_build_object('error','auth_required'); end if;
  select * into c from public.loadq_raffle_config where zone_id = p_zone and enabled;
  if not found then return jsonb_build_object('error','not_open'); end if;
  admin := public.loadq_raffle_is_admin(p_zone);
  -- A permanent number (loadq_raffle_fixed_number) may also waive the geofence.
  select f.number, f.anywhere into fx_num, fx_any from public.loadq_raffle_fixed_number f
   where f.zone_id = p_zone and f.driver_id = uid;

  rid := public.loadq_raffle_ensure_round(p_zone);
  if rid is not null then perform public.loadq_raffle_tick(rid); end if;
  phase := public.loadq_raffle_phase_for(rid, uid, admin);

  if phase not in ('checkin','draw') then
    if admin and phase <> 'sealing' then
      return jsonb_build_object('ok',true,'test',true,'registered',false,
        'provisional_position', (1 + floor(random()*9))::int,
        'note','Test tap — not registered (check-in 05:00–06:01, draw 06:02–07:00).');
    end if;
    return jsonb_build_object('error', case phase when 'sealing' then 'draw_not_open'
                                                  when 'closed'  then 'window_closed'
                                                  else 'not_open' end);
  end if;

  select * into r from public.loadq_raffle_round where id = rid for update;
  select * into mine from public.loadq_raffle_entry where round_id = r.id and driver_id = uid;

  if phase = 'checkin' then
    if mine.id is not null then return jsonb_build_object('error','already_checked_in'); end if;
    if not public.loadq_raffle_eligible(uid) then return jsonb_build_object('error','not_eligible'); end if;
    if c.test_mode and not (uid = any(c.allowed_driver_ids)) then return jsonb_build_object('error','not_eligible'); end if;
    select v.id, v.seats into veh from public.vehicles v where v.driver_id = uid and v.is_active order by v.id limit 1;
    if veh.id is null then return jsonb_build_object('error','no_vehicle'); end if;
    if c.require_geofence and not coalesce(fx_any, false) then
      geo := public.loadq_raffle_where(uid, p_zone, p_lat, p_lng, p_accuracy);
      if not coalesce((geo->>'ok')::boolean, false) then return geo - 'ok'; end if;
    end if;
    if c.one_checkin_per_device and p_device is not null
       and exists(select 1 from public.loadq_raffle_entry e where e.round_id = r.id and e.device_id = p_device and e.driver_id <> uid) then
      return jsonb_build_object('error','duplicate_device');
    end if;
    k := encode(extensions.digest(r.seed_reveal || uid::text, 'sha256'),'hex');
    insert into public.loadq_raffle_entry(round_id, driver_id, vehicle_id, raffle_key, device_id,
          geo_lat, geo_lng, geo_accuracy_m, geo_ok, code_ok, status)
    values (r.id, uid, veh.id, k, p_device, p_lat, p_lng, p_accuracy, true, false, 'checked_in')
    on conflict (round_id, driver_id) do nothing returning id into new_id;
    if new_id is null then return jsonb_build_object('error','already_checked_in'); end if;
    -- Registered after the hat was sealed: no draw. They take their permanent number if it
    -- is free, else the next number after the hat, in the order they register.
    if r.sealed_at is not null then
      late_no := case when fx_num is not null
                       and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = fx_num)
                      then fx_num else public.loadq_raffle_late_number(r.id) end;
      update public.loadq_raffle_entry
         set assigned_number = late_no, drawn_at = now(), code_ok = true, status = 'drawn'
       where id = new_id;
      if not c.test_mode then
        perform set_config('loadq.raffle_insert', '1', true);
        delete from public.queue_entries where driver_id = uid and status <> 'ended';
        insert into public.queue_entries(zone_id, driver_id, vehicle_id, position, status,
              destination_region, seats_boarded, seats_locked, seat_states, joined_at)
        values (r.zone_id, uid, veh.id, late_no, 'waiting', r.destination_region, 0, 0, '[]'::jsonb, now());
      end if;
      return jsonb_build_object('ok',true,'registered',true,'checked_in',true,'entry_id',new_id,
        'late',true,'assigned_number',late_no,'provisional_position',late_no,'final',true,
        'note','Inscrit après le tirage au sort : vous êtes le #'||late_no||' dans la file. / Registered after the hat was sealed: you are #'||late_no||' on the line.');
    end if;
    return jsonb_build_object('ok',true,'registered',true,'checked_in',true,'entry_id',new_id,
      'provisional_position', null,
      'entrant_count',(select count(*) from public.loadq_raffle_entry where round_id = r.id),
      'note','Checked in. The draw opens at '||to_char(r.draw_opens_at at time zone c.timezone,'HH24:MI')||' — come back and draw your number with the code of the day.');
  end if;

  if mine.id is null then return jsonb_build_object('error','not_checked_in'); end if;
  -- Still at the lot? Check-in proved arrival; this proves you did not drive off and
  -- draw on a code someone texted you. (A simulation on 2026-11-19 drew successfully
  -- from 55 km away because this check was missing.)
  if c.require_geofence and not coalesce(fx_any, false) then
    geo := public.loadq_raffle_where(uid, p_zone, p_lat, p_lng, p_accuracy);
    if not coalesce((geo->>'ok')::boolean, false) then return geo - 'ok'; end if;
  end if;
  if mine.assigned_number is not null then return jsonb_build_object('error','already_raffled','assigned_number',mine.assigned_number); end if;
  if c.require_code and not (p_code is not null and btrim(p_code) = r.code) then return jsonb_build_object('error','bad_code'); end if;

  -- 2026-12-06: a number promised to this driver for today is theirs — but only now, after the
  -- code and the tap on "Tirer mon numéro", like everyone else's draw.
  select p.number into ticket from public.loadq_raffle_promised p
   where p.zone_id = p_zone and p.on_date = r.service_date and p.driver_id = uid
     and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = p.number);
  -- 2026-12-07: a permanent number is also given here, at the draw, after the code.
  if ticket is null and fx_num is not null
     and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = fx_num) then
    ticket := fx_num;
  end if;
  if ticket is null then ticket := public.loadq_raffle_ticket(r.id); end if;
  update public.loadq_raffle_entry
     set assigned_number = ticket, drawn_at = now(), code_ok = true, status = 'drawn'
   where id = mine.id;

  if not c.test_mode then
    perform set_config('loadq.raffle_insert', '1', true);
    delete from public.queue_entries where driver_id = uid and status <> 'ended';
    insert into public.queue_entries(zone_id, driver_id, vehicle_id, position, status,
          destination_region, seats_boarded, seats_locked, seat_states, joined_at)
    values (r.zone_id, uid, mine.vehicle_id, ticket, 'waiting', r.destination_region, 0, 0, '[]'::jsonb, now());
    -- No loading during the draw: everyone waits; finalize at 07:00 starts the lowest number.
  end if;

  return jsonb_build_object('ok',true,'registered',true,'entry_id',mine.id,
    'provisional_position',ticket, 'assigned_number',ticket,'final',true,
    'entrant_count',(select count(*) from public.loadq_raffle_entry where round_id = r.id and assigned_number is not null),
    'note','Your number is '||ticket||' — you are #'||ticket||' on the line.');
end 
$function$;

insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-07', '5f2f8dd4-af05-42a4-bece-1e463c129f5a', 1, 'Dolly Kilimba'),
  ('ottawa-universal-grocery', '2026-12-07', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 2, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-07', '5bac3e96-f3c5-4fb5-81a6-1b1b5e9c1f8a', 3, 'Harold F'),
  ('ottawa-universal-grocery', '2026-12-07', 'b874221c-d23b-4f60-96c5-0887a95e9e09', 5, 'Marius Talom Serge')
on conflict do nothing;
