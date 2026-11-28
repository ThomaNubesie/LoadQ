-- ============================================================================
-- Raffle: permanent number holders can be checked in automatically — 2026-11-28
--
-- Thomas (UG #4, "from anywhere") was not able to check in from anywhere: the APP will not send
-- a check-in without a GPS fix (8 s, high accuracy), so indoors / no fix it stops at
-- "location required" before the server sees it. The server already waives the geofence for him.
-- auto_checkin = true: at the seal he is checked in (if he has not tapped) and gets #4 — no tap,
-- no GPS needed. Turn off with: update loadq_raffle_fixed_number set auto_checkin = false ...
-- ============================================================================
set check_function_bodies = off;
alter table public.loadq_raffle_fixed_number add column if not exists auto_checkin boolean not null default false;
update public.loadq_raffle_fixed_number set auto_checkin = true
 where zone_id = 'ottawa-universal-grocery' and driver_id = '329b4603-355c-4058-895c-37826ef147ca';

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
