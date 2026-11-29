-- When a driver ENTERED and LEFT a lot (Thomas, 2026-11-29: "time stamps of when drivers entered
-- the lot and exited the lot", on the sheet and in incident reports).
-- Built from the app's GPS fixes (update_my_location / loadq_report_location): the first fix
-- inside a lot's radius opens a visit (arrived_at); the first fix outside 1.5× the radius closes it
-- (left_at) — the margin stops GPS jitter at the edge from logging false exits. Only LoadQ
-- drivers whose app shares its location are covered.
create table if not exists public.loadq_lot_visits (
  id           bigserial primary key,
  driver_id    uuid not null references public.drivers(id) on delete cascade,
  zone_id      text not null,
  arrived_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  left_at      timestamptz
);
create index if not exists loadq_lot_visits_open on public.loadq_lot_visits (driver_id) where left_at is null;
create index if not exists loadq_lot_visits_zone_day on public.loadq_lot_visits (zone_id, arrived_at desc);
alter table public.loadq_lot_visits enable row level security;   -- read through the functions below

create or replace function public.loadq__dist_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
       + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

create or replace function public.loadq__lot_visit_track(p_driver uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_open public.loadq_lot_visits; z record;
begin
  if p_driver is null or p_lat is null or p_lng is null then return; end if;
  select * into v_open from public.loadq_lot_visits where driver_id = p_driver and left_at is null order by arrived_at desc limit 1;
  if v_open.id is not null then
    select latitude, longitude, coalesce(radius_meters, 300) r into z from public.zones where id = v_open.zone_id;
    if z.latitude is not null and public.loadq__dist_m(p_lat, p_lng, z.latitude, z.longitude) <= z.r * 1.5 then
      update public.loadq_lot_visits set last_seen_at = now() where id = v_open.id;
      return;
    end if;
    update public.loadq_lot_visits set left_at = now() where id = v_open.id;   -- out of that lot
  end if;
  -- inside a lot now? (nearest one within its radius)
  select id into z from public.zones
   where is_active and latitude is not null and longitude is not null
     and public.loadq__dist_m(p_lat, p_lng, latitude, longitude) <= coalesce(radius_meters, 300)
   order by public.loadq__dist_m(p_lat, p_lng, latitude, longitude) limit 1;
  if z.id is not null then
    insert into public.loadq_lot_visits (driver_id, zone_id) values (p_driver, z.id);
  end if;
exception when others then return;   -- never break a location update
end $$;
revoke all on function public.loadq__lot_visit_track(uuid, double precision, double precision) from public, anon, authenticated;

-- the two location entry points feed the log
create or replace function public.update_my_location(p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or p_lat is null or p_lng is null then return; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  update public.drivers set current_lat = p_lat, current_lng = p_lng, location_at = now() where id = auth.uid();
  if found then perform public.loadq__lot_visit_track(auth.uid(), p_lat, p_lng); end if;
end $$;

create or replace function public.loadq_report_location(p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.drivers set current_lat = p_lat, current_lng = p_lng, location_at = now() where id = auth.uid();
  if found then perform public.loadq__lot_visit_track(auth.uid(), p_lat, p_lng); end if;
end $$;

-- A stale open visit (phone stopped reporting) is closed at its last sighting + 30 min, so a
-- driver who switched their phone off does not appear to be at the lot forever.
create or replace function public.loadq_lot_visits_close_stale()
returns int language sql security definer set search_path to 'public' as $$
  with c as (update public.loadq_lot_visits set left_at = last_seen_at
              where left_at is null and last_seen_at < now() - interval '30 minutes' returning 1)
  select count(*)::int from c;
$$;
revoke all on function public.loadq_lot_visits_close_stale() from public, anon, authenticated;
select cron.schedule('loadq-lot-visits-close-stale', '*/10 * * * *', $$select public.loadq_lot_visits_close_stale()$$);

-- For the sheet: today's arrival / departure at this lot for the drivers on screen.
create or replace function public.loadq_lot_times(p_zone text, p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare tz text := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
begin
  if not public.loadq_can_write_list(p_zone) then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(d, jsonb_build_object('arrived', a, 'left', l, 'here', h)) from (
    select v.driver_id d, min(v.arrived_at) a,
           case when bool_or(v.left_at is null) then null else max(v.left_at) end l,
           bool_or(v.left_at is null) h
      from public.loadq_lot_visits v
     where v.zone_id = p_zone and v.driver_id = any(p_ids)
       and (v.arrived_at at time zone tz)::date = (now() at time zone tz)::date
     group by v.driver_id) x), '{}'::jsonb);
end $$;
revoke all on function public.loadq_lot_times(text, uuid[]) from public, anon;
grant execute on function public.loadq_lot_times(text, uuid[]) to authenticated;

-- For incident reports: the visits at a lot on a day for the vehicle with this plate.
create or replace function public.loadq_lot_visits_for_plate(p_zone text, p_plate text, p_day date)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare tz text := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
        v_drv uuid; v_name text;
begin
  if not public.loadq_can_write_list(p_zone) and auth.role() <> 'service_role' then return jsonb_build_object('ok', false); end if;
  select v.driver_id, d.full_name into v_drv, v_name from public.vehicles v join public.drivers d on d.id = v.driver_id
   where upper(regexp_replace(coalesce(v.plate,''), '\s', '', 'g')) = upper(regexp_replace(coalesce(p_plate,''), '\s', '', 'g'))
     and coalesce(p_plate,'') <> '' order by v.is_active desc limit 1;
  if v_drv is null then return jsonb_build_object('ok', true, 'known', false); end if;
  return jsonb_build_object('ok', true, 'known', true, 'driver', v_name,
    'visits', coalesce((select jsonb_agg(jsonb_build_object('arrived', arrived_at, 'left', left_at) order by arrived_at)
      from public.loadq_lot_visits where driver_id = v_drv and zone_id = p_zone
       and (arrived_at at time zone tz)::date = p_day), '[]'::jsonb));
end $$;
revoke all on function public.loadq_lot_visits_for_plate(text, text, date) from public, anon;
grant execute on function public.loadq_lot_visits_for_plate(text, text, date) to authenticated, service_role;

-- For the driver app: the driver's own arrivals and departures (newest first).
create or replace function public.loadq_my_lot_visits(p_days int default 7)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('zone_id', v.zone_id, 'zone', z.name, 'arrived', v.arrived_at, 'left', v.left_at)
                            order by v.arrived_at desc), '[]'::jsonb)
    from public.loadq_lot_visits v left join public.zones z on z.id = v.zone_id
   where auth.uid() is not null and v.driver_id = auth.uid()
     and v.arrived_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 60)));
$$;
revoke all on function public.loadq_my_lot_visits(int) from public, anon;
grant execute on function public.loadq_my_lot_visits(int) to authenticated;
