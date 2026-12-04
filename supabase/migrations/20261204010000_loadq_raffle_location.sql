-- Raffle location check (Thomas, 2026-12-04: "during code entry some people are rejected even after
-- multiple tries for location. rodrigue and prosper had the same issue. it should load on first entry.")
-- Cause: the app takes ONE GPS reading (8 s) when the button is pressed; at 6 a.m. in a car the GPS is
-- cold, so the first reading is missing, coarse (> 75 m) or drifted (> 70 m). On 12-03 the server's own
-- background GPS had Rodrigue AT the lot 05:57-06:16 while his draw kept being refused.
-- Now a driver is at the lot when ANY of these holds:
--   * the phone reading is inside the lot, or its error circle (accuracy <= 100 m) reaches the lot;
--   * the background GPS saw them at this lot in the last 10 minutes (loadq_lot_visits);
--   * their last position (drivers.current_lat/lng, <= 10 min old) is within the lot + 30 m.
-- A reading from far away is still refused (the 2026-11-19 55 km test stays blocked).
-- Every attempt (accepted or refused, with the reason) is logged in loadq_raffle_attempts.

create table if not exists public.loadq_raffle_attempts (
  id bigserial primary key, at timestamptz not null default now(), zone_id text, driver_id uuid,
  ok boolean, error text, distance_m int, accuracy_m int, source text, has_code boolean
);
alter table public.loadq_raffle_attempts enable row level security;

create or replace function public.loadq_raffle_where(p_uid uuid, p_zone text, p_lat double precision, p_lng double precision, p_acc double precision)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $fn$
declare c public.loadq_raffle_config; dist double precision; d public.drivers;
begin
  select * into c from public.loadq_raffle_config where zone_id = p_zone;
  if p_lat is not null and p_lng is not null then
    dist := public.loadq_haversine_m(p_lat, p_lng, c.geofence_lat, c.geofence_lng);
    if dist <= c.geofence_radius_m
       or (p_acc is not null and p_acc <= 100 and dist - p_acc <= c.geofence_radius_m) then
      return jsonb_build_object('ok', true, 'source', 'phone', 'distance_m', round(dist));
    end if;
  end if;
  if exists (select 1 from public.loadq_lot_visits v where v.driver_id = p_uid and v.zone_id = p_zone
               and v.last_seen_at > now() - interval '10 minutes'
               and (v.left_at is null or v.left_at > now() - interval '10 minutes')) then
    return jsonb_build_object('ok', true, 'source', 'lot_visit', 'distance_m', round(dist));
  end if;
  select * into d from public.drivers where id = p_uid;
  if d.location_at > now() - interval '10 minutes' and d.current_lat is not null
     and public.loadq_haversine_m(d.current_lat, d.current_lng, c.geofence_lat, c.geofence_lng) <= c.geofence_radius_m + 30 then
    return jsonb_build_object('ok', true, 'source', 'last_position', 'distance_m', round(dist));
  end if;
  if p_lat is null or p_lng is null then return jsonb_build_object('ok', false, 'error', 'location_required'); end if;
  if p_acc is not null and p_acc > 100 then return jsonb_build_object('ok', false, 'error', 'low_gps_accuracy', 'distance_m', round(dist)); end if;
  return jsonb_build_object('ok', false, 'error', 'not_at_lot', 'distance_m', round(dist));
end $fn$;
revoke all on function public.loadq_raffle_where(uuid, text, double precision, double precision, double precision) from public, anon, authenticated;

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

  ticket := public.loadq_raffle_ticket(r.id);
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

revoke all on function public.loadq__raffle_enter_core(text, double precision, double precision, double precision, text, text) from public, anon, authenticated;

-- The function the app calls: same arguments, same answers, plus a log line for every attempt.
create or replace function public.loadq_raffle_enter(p_zone text, p_lat double precision, p_lng double precision,
  p_accuracy double precision, p_code text, p_device text)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare res jsonb; c public.loadq_raffle_config;
begin
  res := public.loadq__raffle_enter_core(p_zone, p_lat, p_lng, p_accuracy, p_code, p_device);
  begin
    select * into c from public.loadq_raffle_config where zone_id = p_zone;
    insert into public.loadq_raffle_attempts (zone_id, driver_id, ok, error, distance_m, accuracy_m, source, has_code)
    values (p_zone, auth.uid(), res->>'error' is null, res->>'error',
            case when p_lat is not null and c.zone_id is not null then round(public.loadq_haversine_m(p_lat, p_lng, c.geofence_lat, c.geofence_lng)) end,
            round(p_accuracy), case when p_lat is null then 'no_fix' else 'phone' end, nullif(btrim(coalesce(p_code,'')), '') is not null);
  exception when others then null;   -- logging never blocks the raffle
  end;
  return res;
end $fn$;
grant execute on function public.loadq_raffle_enter(text, double precision, double precision, double precision, text, text) to authenticated;
