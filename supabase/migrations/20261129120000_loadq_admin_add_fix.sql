-- The tablet could not add anyone: loadq_admin_add had TWO overloads,
--   loadq_admin_add(text,text,uuid,int)             -- older
--   loadq_admin_add(text,text,uuid,int,int)         -- adds p_minutes
-- and because both carry defaults, a 3- or 4-argument call matches both. Postgres
-- answers "function is not unique / could not choose a best candidate", so the add
-- fails before it starts. Drop the older one; the 5-arg version is a superset.
drop function if exists public.loadq_admin_add(text, text, uuid, integer);

-- Pick the right car for a multi-vehicle driver. The old line was
--   order by is_active desc nulls last limit 1
-- with no tiebreaker, so a driver with two active cars got an arbitrary one —
-- Fabio Tiem has a Sienna (7 seats) and a Corolla (4) and could be queued with
-- either. Prefer the most seats: it matches the car these drivers actually run
-- (Fabio → Sienna, Thomas Shalo → Odyssey over the Audi) and a carpool queue
-- should never default to the smaller vehicle.
create or replace function public.loadq_admin_add(
  p_zone text, p_dest text, p_driver_id uuid,
  p_pos integer default null, p_minutes integer default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; new_id uuid; v_pos int;
begin
  if not public.loadq_is_admin() then raise exception 'not authorized'; end if;
  if exists(select 1 from public.queue_entries
            where zone_id = p_zone and (destination_region is not distinct from p_dest)
              and driver_id = p_driver_id and status in ('loading','waiting','standby')) then
    raise exception 'driver already in this line';
  end if;
  -- a driver may only hold one active entry anywhere; say so in words rather than
  -- letting the unique index surface as a raw constraint error on the tablet
  if exists(select 1 from public.queue_entries
            where driver_id = p_driver_id and status <> 'ended') then
    raise exception 'driver is already in another line';
  end if;

  select id into v from public.vehicles
   where driver_id = p_driver_id and is_active
   order by seats desc nulls last, created_at desc
   limit 1;
  if v is null then
    select id into v from public.vehicles where driver_id = p_driver_id
     order by seats desc nulls last, created_at desc limit 1;
  end if;
  if v is null then raise exception 'driver has no vehicle on file'; end if;

  if p_pos is not null and p_pos > 0 and p_pos < 100 and not exists(
       select 1 from public.queue_entries
        where zone_id = p_zone and (destination_region is not distinct from p_dest)
          and position = p_pos and status in ('loading','waiting','standby')) then
    v_pos := p_pos;
  else
    select coalesce(max(position),0) + 1 into v_pos from public.queue_entries
      where zone_id = p_zone and (destination_region is not distinct from p_dest)
        and status in ('loading','waiting','standby') and position < 100;
  end if;

  insert into public.queue_entries (zone_id, driver_id, vehicle_id, destination_region,
        status, position, seats_boarded, seats_locked, seat_states, joined_at,
        load_minutes_override)
  values (p_zone, p_driver_id, v, p_dest, 'waiting', v_pos, 0, 0, '[]'::jsonb, now(), p_minutes)
  returning id into new_id;

  perform public.loadq_sync_loader(p_zone, p_dest);
  return new_id;
end $$;
