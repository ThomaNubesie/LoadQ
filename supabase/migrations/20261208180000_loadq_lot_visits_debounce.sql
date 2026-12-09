-- Lot visits cut into one-minute pieces (Thomas's screenshot 2026-12-08: "arrived 7:36 · left 7:36" every minute).
-- Since tracking began (2026-11-29) phones send two location streams (app open + background); one is often a stale
-- or wrong fix. The server trusted every single report: one "far" report closed the visit, the next good one opened
-- a new one. That also stopped automatic queueing on arrival, which needs 5 minutes of unbroken presence.
-- Thomas: "yes apply all three".
--   1. One far report no longer ends a visit: it ends only after 3 minutes with no report from the lot, and the
--      visit's end is the moment he was last seen there.
--   2. Back at the same lot within 10 minutes: the previous visit continues instead of a new one.
--   3. The last 9 days are merged: visits at the same lot less than 10 minutes apart become one.

create or replace function public.loadq__lot_visit_track(p_driver uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_open public.loadq_lot_visits; z record; v_id uuid;
begin
  if p_driver is null or p_lat is null or p_lng is null then return; end if;
  select * into v_open from public.loadq_lot_visits where driver_id = p_driver and left_at is null order by arrived_at desc limit 1;
  if v_open.id is not null then
    select latitude, longitude, coalesce(radius_meters, 300) r into z from public.zones where id = v_open.zone_id;
    if z.latitude is not null and public.loadq__dist_m(p_lat, p_lng, z.latitude, z.longitude) <= z.r * 1.5 then
      update public.loadq_lot_visits set last_seen_at = now() where id = v_open.id;
      return;
    end if;
    -- a far report: believe it only when nothing has placed him at the lot for 3 minutes
    if v_open.last_seen_at > now() - interval '3 minutes' then return; end if;
    update public.loadq_lot_visits set left_at = v_open.last_seen_at where id = v_open.id;
  end if;
  -- inside a lot now? (nearest one within its radius)
  select id into z from public.zones
   where is_active and latitude is not null and longitude is not null
     and public.loadq__dist_m(p_lat, p_lng, latitude, longitude) <= coalesce(radius_meters, 300)
   order by public.loadq__dist_m(p_lat, p_lng, latitude, longitude) limit 1;
  if z.id is null then return; end if;
  -- back within 10 minutes: the same visit continues
  update public.loadq_lot_visits set left_at = null, last_seen_at = now()
   where id = (select id from public.loadq_lot_visits
                where driver_id = p_driver and zone_id = z.id and left_at > now() - interval '10 minutes'
                order by left_at desc limit 1)
  returning id into v_id;
  if v_id is null then
    insert into public.loadq_lot_visits (driver_id, zone_id) values (p_driver, z.id);
  end if;
exception when others then return;   -- never break a location update
end $function$;

-- 3. Merge the pieces of the last 9 days (gaps-and-islands per driver and lot).
with v as (
  select id, driver_id, zone_id, arrived_at, left_at, last_seen_at, queued_at, queued_entry_id,
         case when arrived_at - lag(coalesce(left_at, last_seen_at)) over w < interval '10 minutes' then 0 else 1 end as new_island
    from public.loadq_lot_visits
   where arrived_at > now() - interval '9 days'
  window w as (partition by driver_id, zone_id order by arrived_at)
), isl as (
  select *, sum(new_island) over (partition by driver_id, zone_id order by arrived_at) as island from v
), agg as (
  select driver_id, zone_id, island,
         (array_agg(id order by arrived_at))[1] as keep_id,
         min(arrived_at) as arrived_at,
         case when bool_or(left_at is null) then null else max(left_at) end as left_at,
         max(last_seen_at) as last_seen_at,
         min(queued_at) as queued_at,
         (array_agg(queued_entry_id order by arrived_at) filter (where queued_entry_id is not null))[1] as queued_entry_id,
         array_agg(id) as ids
    from isl group by driver_id, zone_id, island having count(*) > 1
), upd as (
  update public.loadq_lot_visits l
     set arrived_at = a.arrived_at, left_at = a.left_at, last_seen_at = a.last_seen_at,
         queued_at = a.queued_at, queued_entry_id = coalesce(a.queued_entry_id, l.queued_entry_id)
    from agg a where l.id = a.keep_id
  returning l.id
)
delete from public.loadq_lot_visits l
 using agg a where l.id = any(a.ids) and l.id <> a.keep_id;
