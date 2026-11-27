-- ============================================================================
-- LoadQ raffle: two-week schedule at Universal Grocery + admin late check-in — 2026-11-27
--
-- Thomas, for Mon 2026-11-30 .. Sun 2026-12-13 (back to today's times on Mon 2026-12-14):
--   registration 05:00-06:45 (was 06:02), raffle 06:02-07:15 (was 07:00),
--   reminder text 06:15 (was 05:45), line-card MMS 08:00 (was 07:01).
-- From now on: raffle admins may register until 07:10.
-- Someone who registers after the hat is sealed gets "the next number after the hat".
--
-- How:
--   * The day's times stay in loadq_raffle_config; two one-off pg_cron jobs flip UG's
--     config at 00:01 on 2026-11-30 and back at 00:01 on 2026-12-14 (then unschedule
--     themselves). Everything that reads the config follows: the round, the reminder
--     and opening texts (their times are read from the config), the self-join block,
--     the code card (reads the round).
--   * New config columns: admin_checkin_until_local (07:10 on every lot),
--     reminder_local (05:45), line_cards_local (07:01). Crons 56 and 57 read them.
--   * The hat is sealed at the EARLIER of check-in close and draw opening (06:02).
--   * loadq_raffle_phase_for(): the phase as one driver sees it. While registration
--     overlaps the draw, a registered driver sees 'draw' and an unregistered one
--     'checkin'; an admin who has not registered sees 'checkin' until 07:10.
--     With no overlap and no admin, it equals loadq_raffle_phase().
--   * Registering after the seal assigns the number at once (permanent number if
--     free, else loadq_raffle_late_number()) and puts the driver on the line.
--   NOTE: an admin's late registration needs an open round, so after 2026-12-14
--   (raffle closes 07:00) the admin window effectively ends at 07:00.
-- ============================================================================
set check_function_bodies = off;

alter table public.loadq_raffle_config add column if not exists admin_checkin_until_local time;
alter table public.loadq_raffle_config add column if not exists reminder_local   time not null default '05:45';
alter table public.loadq_raffle_config add column if not exists line_cards_local time not null default '07:01';
update public.loadq_raffle_config set admin_checkin_until_local = '07:10' where admin_checkin_until_local is null;

alter table public.loadq_raffle_round add column if not exists admin_checkin_until timestamptz;
-- Numbers handed out AT the seal (permanent numbers, reserved #1) are flagged, so the hat and
-- the late numbering never depend on comparing timestamps.
alter table public.loadq_raffle_entry add column if not exists seal_assigned boolean not null default false;

-- ---- loadq_raffle_phase_for
create or replace function public.loadq_raffle_phase_for(p_round uuid, p_uid uuid, p_admin boolean)
returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare base text; r public.loadq_raffle_round; mine_id uuid;
begin
  base := public.loadq_raffle_phase(p_round);
  select * into r from public.loadq_raffle_round where id = p_round;
  if not found or r.status <> 'open' then return base; end if;
  select id into mine_id from public.loadq_raffle_entry where round_id = r.id and driver_id = p_uid;
  if mine_id is not null then
    -- registered, and the draw has opened while registration is still running
    if base = 'checkin' and r.draw_opens_at is not null and now() >= r.draw_opens_at then return 'draw'; end if;
    return base;
  end if;
  if now() >= r.checkin_opens_at and now() < r.draw_at
     and (now() < r.checkin_closes_at
          or (coalesce(p_admin,false) and r.admin_checkin_until is not null and now() < r.admin_checkin_until)) then
    return 'checkin';
  end if;
  return base;
end $function$;

-- ---- loadq_raffle_late_number
-- The next number after the hat: the hat is the lowest (hat_size - k) numbers not handed
-- out at the seal (same rule as loadq_raffle_ticket); late registrants count on from its
-- top, skipping any number already taken (e.g. a permanent #4 above a small hat).
create or replace function public.loadq_raffle_late_number(p_round uuid)
returns int language plpgsql stable security definer set search_path to 'public' as $function$
declare r public.loadq_raffle_round; pre int[]; k int; top int; n int;
begin
  select * into r from public.loadq_raffle_round where id = p_round;
  select coalesce(array_agg(assigned_number), '{}') into pre from public.loadq_raffle_entry
   where round_id = p_round and assigned_number is not null and seal_assigned;
  k := coalesce(array_length(pre,1),0);
  select coalesce(max(i),0) into top from (
     select i from generate_series(1, coalesce(r.hat_size,0) + k) i
      where not (i = any(pre)) order by i limit greatest(coalesce(r.hat_size,0) - k, 0)) h;
  n := top + 1;
  while exists (select 1 from public.loadq_raffle_entry e where e.round_id = p_round and e.assigned_number = n) loop
    n := n + 1;
  end loop;
  return n;
end $function$;

-- ---- loadq_raffle_ensure_round
CREATE OR REPLACE FUNCTION public.loadq_raffle_ensure_round(p_zone text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c public.loadq_raffle_config; svc date; opens timestamptz; closes timestamptz;
        dopen timestamptz; draws timestamptz; adm timestamptz; rid uuid; s text; code text;
begin
  select * into c from public.loadq_raffle_config where zone_id = p_zone and enabled;
  if not found then return null; end if;
  svc    := (now() at time zone c.timezone)::date;
  opens  := (svc + c.checkin_opens_local)  at time zone c.timezone;
  closes := (svc + c.checkin_closes_local) at time zone c.timezone;
  dopen  := (svc + c.draw_opens_local)     at time zone c.timezone;
  draws  := (svc + c.draw_at_local)        at time zone c.timezone;
  adm    := case when c.admin_checkin_until_local is null then null
                 else (svc + c.admin_checkin_until_local) at time zone c.timezone end;
  if now() < opens or now() >= draws then return null; end if;
  select id into rid from public.loadq_raffle_round where zone_id = p_zone and service_date = svc;
  if rid is not null then return rid; end if;
  s    := encode(extensions.gen_random_bytes(32),'hex');
  code := case when c.require_code
               then lpad((floor(random()*power(10, c.code_len)))::bigint::text, c.code_len, '0') end;
  insert into public.loadq_raffle_round(zone_id, service_date, destination_region, status,
        checkin_opens_at, checkin_closes_at, draw_opens_at, draw_at, admin_checkin_until, seed_commit, seed_reveal, code)
  values (p_zone, svc, c.destination_region, 'open', opens, closes, dopen, draws, adm,
          encode(extensions.digest(s,'sha256'),'hex'), s, code)
  on conflict (zone_id, service_date) do nothing
  returning id into rid;
  if rid is null then select id into rid from public.loadq_raffle_round where zone_id = p_zone and service_date = svc; end if;
  return rid;
end $function$;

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
  -- The hat is sealed when check-in closes OR when the draw opens, whichever is first:
  -- with check-in running past the draw opening (05:00-06:45 vs draw 06:02), the hat
  -- is whoever registered by 06:02 and later registrants are numbered after it.
  if r.hat_size is null and r.checkin_closes_at is not null
     and now() >= least(r.checkin_closes_at, coalesce(r.draw_opens_at, r.checkin_closes_at)) then
    update public.loadq_raffle_round
       set hat_size = (select count(*) from public.loadq_raffle_entry where round_id = r.id), sealed_at = now()
     where id = r.id;
    -- Permanent numbers first: a driver who holds one and checked in gets it at the seal.
    update public.loadq_raffle_entry en
       set assigned_number = f.number, drawn_at = now(), code_ok = true, status = 'drawn', seal_assigned = true
      from public.loadq_raffle_fixed_number f
     where en.round_id = r.id and f.zone_id = r.zone_id and f.driver_id = en.driver_id
       and en.assigned_number is null
       and not exists (select 1 from public.loadq_raffle_entry x where x.round_id = r.id and x.assigned_number = f.number);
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

-- ---- loadq_raffle_status
CREATE OR REPLACE FUNCTION public.loadq_raffle_status(p_zone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); c public.loadq_raffle_config; rid uuid; r public.loadq_raffle_round;
        mine public.loadq_raffle_entry; elig boolean; admin boolean; phase text;
begin
  if uid is null then return jsonb_build_object('error','auth_required'); end if;
  select * into c from public.loadq_raffle_config where zone_id = p_zone;
  rid := public.loadq_raffle_ensure_round(p_zone);
  if rid is null then
    select id into rid from public.loadq_raffle_round
     where zone_id = p_zone and service_date = (now() at time zone coalesce(c.timezone,'America/Toronto'))::date;
  end if;
  if rid is not null then perform public.loadq_raffle_tick(rid); select * into r from public.loadq_raffle_round where id = rid; end if;
  elig  := public.loadq_raffle_eligible(uid) and (coalesce(c.test_mode,false) = false or uid = any(c.allowed_driver_ids));
  admin := public.loadq_raffle_is_admin(p_zone);
  phase := public.loadq_raffle_phase_for(rid, uid, admin);
  if rid is not null then select * into mine from public.loadq_raffle_entry where round_id = rid and driver_id = uid; end if;
  return jsonb_build_object(
    'zone', p_zone, 'round_id', r.id, 'status', coalesce(r.status,'none'), 'phase', phase,
    'test_mode', coalesce(c.test_mode,false), 'is_admin', coalesce(admin,false),
    'window_open', phase in ('checkin','draw'),
    'checkin_opens_at', r.checkin_opens_at, 'checkin_closes_at', r.checkin_closes_at,
    'draw_opens_at', r.draw_opens_at, 'draw_at', r.draw_at,
    'seed_commit', r.seed_commit, 'hat_size', r.hat_size,
    'entrant_count', coalesce((select count(*) from public.loadq_raffle_entry where round_id = r.id),0),
    'drawn_count',   coalesce((select count(*) from public.loadq_raffle_entry where round_id = r.id and assigned_number is not null),0),
    'eligible', coalesce(elig,false),
    'checked_in', mine.id is not null,
    'already_raffled', mine.assigned_number is not null,
    'excluded', coalesce(mine.status = 'excluded', false),
    'my_number', mine.assigned_number,
    'can_raffle', coalesce(
        (phase = 'checkin' and elig and mine.id is null)
     or (phase = 'draw' and mine.id is not null and mine.assigned_number is null)
     or (admin and phase not in ('checkin','draw','sealing')), false)
  );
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
   where round_id = p_round and assigned_number is not null and seal_assigned;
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

-- ---- cron 56: reminder at config.reminder_local (05:45, 06:15 during the two weeks)
select cron.alter_job(56, command := $c$
do $$
declare k text; t time;
begin
  select min(reminder_local) into t from public.loadq_raffle_config where enabled;
  t := coalesce(t, time '05:45');
  if (now() at time zone 'America/Toronto')::time <  t
  or (now() at time zone 'America/Toronto')::time >= t + interval '1 minute' then return; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'edge_service_key';
  perform net.http_post(
    url     := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-raffle-push',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||k),
    timeout_milliseconds := 30000,
    body    := jsonb_build_object('phase','reminder'));
end $$;
$c$);

-- ---- cron 57: line cards from config.line_cards_local for 30 min (07:01, 08:00 during the two weeks)
select cron.alter_job(57, command := $c$
  select net.http_post(
    url     := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-line-card',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
               (select decrypted_secret from vault.decrypted_secrets where name = 'edge_service_key')),
    body    := jsonb_build_object('round_id', r.id), timeout_milliseconds := 120000)
  from public.loadq_raffle_round r
  join public.loadq_raffle_config c on c.zone_id = r.zone_id and c.enabled and not c.test_mode
  where r.service_date = (now() at time zone 'America/Toronto')::date
    and r.status = 'drawn' and r.line_cards_at is null
    and (now() at time zone 'America/Toronto')::time >= c.line_cards_local
    and (now() at time zone 'America/Toronto')::time <  c.line_cards_local + interval '30 minutes';
$c$);

-- ---- the two-week switch (pg_cron runs in UTC: 05:01 UTC = 00:01 in Ottawa, EST)
select cron.unschedule(jobid) from cron.job where jobname in ('loadq-raffle-ug-2wk-start','loadq-raffle-ug-2wk-end');
select cron.schedule('loadq-raffle-ug-2wk-start', '1 5 30 11 *', $c$
  do $$ begin
    if (now() at time zone 'America/Toronto')::date <> date '2026-11-30' then return; end if;
    update public.loadq_raffle_config
       set checkin_closes_local = '06:45', draw_at_local = '07:15',
           reminder_local = '06:15', line_cards_local = '08:00', updated_at = now()
     where zone_id = 'ottawa-universal-grocery';
    perform cron.unschedule('loadq-raffle-ug-2wk-start');
  end $$;
$c$);
select cron.schedule('loadq-raffle-ug-2wk-end', '1 5 14 12 *', $c$
  do $$ begin
    if (now() at time zone 'America/Toronto')::date <> date '2026-12-14' then return; end if;
    update public.loadq_raffle_config
       set checkin_closes_local = '06:02', draw_at_local = '07:00',
           reminder_local = '05:45', line_cards_local = '07:01', updated_at = now()
     where zone_id = 'ottawa-universal-grocery';
    perform cron.unschedule('loadq-raffle-ug-2wk-end');
  end $$;
$c$);
