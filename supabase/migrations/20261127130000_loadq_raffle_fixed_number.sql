-- ============================================================================
-- LoadQ raffle: permanent numbers — 2026-11-27
--
-- Thomas: "I get a permanent raffle number of 4. I can sign in from anywhere and
-- raffle from anywhere. I maintain position 4 every day."
--
--   * loadq_raffle_fixed_number(zone, driver, number, anywhere). Thomas = UG #4, anywhere.
--   * He still checks in each morning; `anywhere` waives the geofence at check-in and draw.
--   * At the seal he is given his number (no code, no draw), before the reserved #1.
--     The others draw from the remaining numbers (loadq_raffle_ticket skips taken numbers).
--   * At line clear EVERY pre-numbered entry is put on the line (was: #1 only).
--   * Not checked in that day -> his number stays in the hat, like the reserved #1.
-- ============================================================================
set check_function_bodies = off;

create table if not exists public.loadq_raffle_fixed_number (
  zone_id    text not null,
  driver_id  uuid not null references public.drivers(id) on delete cascade,
  number     int  not null check (number > 0),
  anywhere   boolean not null default false,
  note       text,
  created_at timestamptz not null default now(),
  primary key (zone_id, driver_id),
  unique (zone_id, number)
);
alter table public.loadq_raffle_fixed_number enable row level security;

insert into public.loadq_raffle_fixed_number (zone_id, driver_id, number, anywhere, note)
values ('ottawa-universal-grocery', '329b4603-355c-4058-895c-37826ef147ca', 4, true,
        'Thomas Shalo - permanent #4, checks in and draws from anywhere (2026-11-27)')
on conflict (zone_id, driver_id) do update set number = excluded.number, anywhere = excluded.anywhere, note = excluded.note;

-- ---- loadq_raffle_enter
CREATE OR REPLACE FUNCTION public.loadq_raffle_enter(p_zone text, p_lat double precision, p_lng double precision, p_accuracy double precision, p_code text, p_device text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$

declare uid uuid := auth.uid(); c public.loadq_raffle_config; r public.loadq_raffle_round;
        veh record; dist double precision; k text; rid uuid; new_id uuid; ticket int; phase text;
        mine public.loadq_raffle_entry; admin boolean; svc date; opens timestamptz;
        fx_num int; fx_any boolean;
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
  phase := public.loadq_raffle_phase(rid);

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
      if p_lat is null or p_lng is null then return jsonb_build_object('error','location_required'); end if;
      if p_accuracy is not null and p_accuracy > c.max_gps_accuracy_m then return jsonb_build_object('error','low_gps_accuracy'); end if;
      dist := public.loadq_haversine_m(p_lat, p_lng, c.geofence_lat, c.geofence_lng);
      if dist > c.geofence_radius_m then return jsonb_build_object('error','not_at_lot','distance_m',round(dist)); end if;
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
    if p_lat is null or p_lng is null then return jsonb_build_object('error','location_required'); end if;
    if p_accuracy is not null and p_accuracy > c.max_gps_accuracy_m then return jsonb_build_object('error','low_gps_accuracy'); end if;
    dist := public.loadq_haversine_m(p_lat, p_lng, c.geofence_lat, c.geofence_lng);
    if dist > c.geofence_radius_m then return jsonb_build_object('error','not_at_lot','distance_m',round(dist)); end if;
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

-- ---- loadq_raffle_tick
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
  if r.hat_size is null and r.checkin_closes_at is not null and now() >= r.checkin_closes_at then
    update public.loadq_raffle_round
       set hat_size = (select count(*) from public.loadq_raffle_entry where round_id = r.id), sealed_at = now()
     where id = r.id;
    -- Permanent numbers first: a driver who holds one and checked in gets it at the seal.
    update public.loadq_raffle_entry en
       set assigned_number = f.number, drawn_at = now(), code_ok = true, status = 'drawn'
      from public.loadq_raffle_fixed_number f
     where en.round_id = r.id and f.zone_id = r.zone_id and f.driver_id = en.driver_id
       and en.assigned_number is null
       and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = f.number);
    res := public.loadq_raffle_reserved_driver(r.zone_id, r.service_date);
    if res is not null then
      update public.loadq_raffle_entry
         set assigned_number = 1, drawn_at = now(), code_ok = true, status = 'drawn'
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

-- ---- loadq_raffle_ticket
-- The hat holds exactly the numbers the DRAWERS need: the lowest (hat_size - k)
-- numbers that were not handed out at the seal (k = permanent / reserved numbers).
-- Without this, 3 check-ins with Thomas on #4 left 1..3 for 2 drawers and one number
-- (possibly #1) went unused. With no pre-assigned numbers it is 1..hat_size, as before.
CREATE OR REPLACE FUNCTION public.loadq_raffle_ticket(p_round uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare r public.loadq_raffle_round; pool int; v int; nxt int; pre int[];
begin
  select * into r from public.loadq_raffle_round where id = p_round;
  if not found then return null; end if;
  pool := coalesce(r.hat_size, 20);
  select coalesce(array_agg(assigned_number), '{}') into pre from public.loadq_raffle_entry
   where round_id = p_round and assigned_number is not null
     and r.sealed_at is not null and drawn_at <= r.sealed_at;
  for v in select i from (
              select i from generate_series(1, pool + coalesce(array_length(pre,1),0)) i
               where not (i = any(pre)) order by i
               limit greatest(pool - coalesce(array_length(pre,1),0), 0)) c
            order by encode(extensions.digest(r.seed_reveal || ':' || i::text, 'sha256'), 'hex')
  loop
    if not exists (select 1 from public.loadq_raffle_entry e where e.round_id = p_round and e.assigned_number = v) then
      return v;
    end if;
  end loop;
  select coalesce(max(assigned_number), pool) + 1 into nxt from public.loadq_raffle_entry where round_id = p_round;
  return nxt;
end $function$;
