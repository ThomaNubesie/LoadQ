-- ============================================================================
-- LoadQ: URGENCE — 2026-11-27
--
-- A driver with an emergency is put at the front of the line (or wherever the
-- person granting it decides) and leaves with 3 passengers.
--
--   * Limits, per driver, across every line:  1 per week (Monday → Sunday) and
--     2 per calendar month, both on Ottawa/Toronto time. A driver who has used
--     the allowance cannot be granted another until the next week / month.
--   * Granted only by the people in loadq_urgence_granter (Thomas, Yannick Kid,
--     Jospin Leo, Dolly Kilimba as of today). A table, not code — add or remove
--     a row to change who can grant.
--   * "Leaves with 3": queue_entries.seat_cap = 3 for that one trip. Every seat /
--     capacity calculation goes through loadq_cap_seats(), so the sheet, passenger
--     bookings, the public board and the departure check all see 3 seats. The cap
--     lives on the queue entry, so it ends when the car departs.
--   * A cancelled urgence (granted by mistake) does not count toward the limits.
--
-- Placement never strands passengers: if the car currently loading already has
-- passengers aboard or reserved, "front" means right behind it.
-- Paused drivers keep their number: renumbering skips positions they hold.
-- ============================================================================
set check_function_bodies = off;

-- ---------------------------------------------------------------- tables ---
create table if not exists public.loadq_urgence_granter (
  driver_id  uuid primary key references public.drivers(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.loadq_urgence_granter enable row level security;

insert into public.loadq_urgence_granter (driver_id, note) values
  ('329b4603-355c-4058-895c-37826ef147ca', 'Thomas Shalo'),
  ('9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 'Yannick Kid'),
  ('7e707b88-2ac9-4479-8e31-36ae4b48a658', 'Jospin Leo'),
  ('5f2f8dd4-af05-42a4-bece-1e463c129f5a', 'Dolly Kilimba')
on conflict (driver_id) do nothing;

create table if not exists public.loadq_urgence (
  id                 uuid primary key default gen_random_uuid(),
  driver_id          uuid not null references public.drivers(id) on delete cascade,
  entry_id           uuid references public.queue_entries(id) on delete set null,
  zone_id            text not null,
  destination_region text,
  from_position      int,
  to_position        int,
  granted_by         uuid not null,
  granted_at         timestamptz not null default now(),
  note               text,
  cancelled_at       timestamptz,
  cancelled_by       uuid
);
create index if not exists loadq_urgence_driver_idx
  on public.loadq_urgence (driver_id, granted_at desc) where cancelled_at is null;
alter table public.loadq_urgence enable row level security;   -- read/write only through the functions below

alter table public.queue_entries add column if not exists seat_cap   int;
alter table public.queue_entries add column if not exists urgence_id uuid;
alter table public.queue_entries drop constraint if exists queue_entries_seat_cap_check;
alter table public.queue_entries add constraint queue_entries_seat_cap_check
  check (seat_cap is null or seat_cap > 0);

-- ------------------------------------------------------------ the helper ---
-- Vehicle seats as every seat calculation should see them: the car's real seat
-- count (driver included), or cap + 1 when the entry carries a passenger cap.
-- NULL cap → identical to v.seats, so nothing changes for ordinary entries.
create or replace function public.loadq_cap_seats(p_seats int, p_cap int)
returns int language sql immutable as $function$
  select case when p_cap is null or p_seats is null then p_seats
              else least(p_seats, p_cap + 1) end;
$function$;

-- ------------------------------------------------------------- allowance ---
create or replace function public.loadq_can_grant_urgence()
returns boolean language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.loadq_urgence_granter g where g.driver_id = auth.uid());
$function$;

create or replace function public.loadq_urgence_allowance(p_driver uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_local      timestamp := now() at time zone 'America/Toronto';
  v_week_start timestamptz := date_trunc('week',  v_local) at time zone 'America/Toronto';   -- Monday 00:00
  v_month_start timestamptz := date_trunc('month', v_local) at time zone 'America/Toronto';
  v_next_week  timestamptz := (date_trunc('week',  v_local) + interval '1 week')  at time zone 'America/Toronto';
  v_next_month timestamptz := (date_trunc('month', v_local) + interval '1 month') at time zone 'America/Toronto';
  v_week int; v_month int; v_next timestamptz; v_last timestamptz;
begin
  select count(*) filter (where granted_at >= v_week_start),
         count(*) filter (where granted_at >= v_month_start),
         max(granted_at)
    into v_week, v_month, v_last
  from public.loadq_urgence
  where driver_id = p_driver and cancelled_at is null and granted_at >= least(v_week_start, v_month_start);

  if v_week >= 1 and v_month >= 2 then v_next := greatest(v_next_week, v_next_month);
  elsif v_month >= 2 then v_next := v_next_month;
  elsif v_week >= 1 then v_next := v_next_week;
  end if;

  return jsonb_build_object(
    'ok', v_week < 1 and v_month < 2,
    'week_used', v_week, 'week_limit', 1,
    'month_used', v_month, 'month_limit', 2,
    'next_ok_at', v_next,
    'last_at', (select max(granted_at) from public.loadq_urgence where driver_id = p_driver and cancelled_at is null));
end $function$;

-- ----------------------------------------------------------------- grant ---
-- p_pos NULL = front of the line. Otherwise the number the granter chose.
create or replace function public.loadq_list_urgence(
  p_zone text, p_dest text, p_driver uuid,
  p_pos int default null, p_note text default null, p_vehicle uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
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

  -- everyone else on the line, in order
  select array_agg(id order by position) into v_ids from public.queue_entries
   where zone_id = p_zone and destination_region is not distinct from p_dest
     and status in ('loading','waiting','standby') and id <> v_id;
  v_ids := coalesce(v_ids, '{}'::uuid[]);
  v_n := coalesce(array_length(v_ids,1),0);

  -- never jump ahead of a car that already has passengers in it
  select qe.id into v_loader_id from public.queue_entries qe
   where qe.zone_id = p_zone and qe.destination_region is not distinct from p_dest
     and qe.status = 'loading' and qe.id <> v_id
     and (coalesce(qe.seats_boarded,0) > 0 or coalesce(qe.seats_locked,0) > 0)
   limit 1;
  v_min := case when v_loader_id is not null then coalesce(array_position(v_ids, v_loader_id), 0) + 1 else 1 end;
  v_np := greatest(v_min, least(coalesce(p_pos, 1), v_n + 1));
  v_ids := v_ids[1:v_np-1] || v_id || v_ids[v_np:];

  -- renumber, skipping numbers held by paused drivers (they keep their place)
  select coalesce(array_agg(position), '{}') into v_paused from public.queue_entries
   where zone_id = p_zone and destination_region is not distinct from p_dest and status = 'paused';
  update public.queue_entries set position = position + 1000000
   where zone_id = p_zone and destination_region is not distinct from p_dest
     and status in ('waiting','loading','standby');
  v_pos := 0;
  for v_i in 1..array_length(v_ids,1) loop
    v_pos := v_pos + 1;
    while v_pos = any(v_paused) loop v_pos := v_pos + 1; end loop;
    update public.queue_entries set position = v_pos where id = v_ids[v_i];
    if v_ids[v_i] = v_id then v_to := v_pos; end if;
  end loop;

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
    'from',v_from,'to',v_to,'behind_loading_car', v_loader_id is not null and coalesce(p_pos,1) < v_min,
    'allowance', public.loadq_urgence_allowance(p_driver));
end $function$;

-- ---------------------------------------------------------------- cancel ---
-- A mistake: lift the 3-seat cap and give the allowance back. The driver keeps
-- the number they were moved to; move them with the usual tools if needed.
create or replace function public.loadq_list_urgence_cancel(p_entry uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_log uuid; v_name text;
begin
  if not public.loadq_can_grant_urgence() then
    return jsonb_build_object('ok',false,'error','not_an_urgence_granter'); end if;
  select qe.urgence_id, d.full_name into v_log, v_name
    from public.queue_entries qe join public.drivers d on d.id = qe.driver_id where qe.id = p_entry;
  if v_log is null then return jsonb_build_object('ok',false,'error','no_urgence'); end if;
  update public.loadq_urgence set cancelled_at = now(), cancelled_by = auth.uid() where id = v_log;
  update public.queue_entries set seat_cap = null, urgence_id = null where id = p_entry;
  perform public.loadq_seat_sync_entry(p_entry);
  return jsonb_build_object('ok',true,'driver',v_name);
end $function$;

-- -------------------------------------------- what the tablet shows on load ---
create or replace function public.loadq_urgence_me()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select jsonb_build_object('can_grant', public.loadq_can_grant_urgence());
$function$;

-- allowance is visible to granters and list writers only
create or replace function public.loadq_urgence_check(p_driver uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not (public.loadq_can_grant_urgence() or public.loadq_can_write_list(null)) then
    return jsonb_build_object('ok',false,'error','not_allowed'); end if;
  return public.loadq_urgence_allowance(p_driver);
end $function$;

revoke all on function public.loadq_urgence_allowance(uuid) from public, anon, authenticated;
revoke all on function public.loadq_list_urgence(text,text,uuid,int,text,uuid) from public, anon;
revoke all on function public.loadq_list_urgence_cancel(uuid) from public, anon;
revoke all on function public.loadq_urgence_check(uuid) from public, anon;
revoke all on function public.loadq_urgence_me() from public, anon;
grant execute on function public.loadq_list_urgence(text,text,uuid,int,text,uuid) to authenticated;
grant execute on function public.loadq_list_urgence_cancel(uuid) to authenticated;
grant execute on function public.loadq_urgence_check(uuid) to authenticated;
grant execute on function public.loadq_urgence_me() to authenticated;
grant execute on function public.loadq_can_grant_urgence() to authenticated;

-- ============================================================================
-- Every seat / capacity calculation now reads loadq_cap_seats(v.seats, <entry>.seat_cap).
-- Generated from the live definitions on 2026-11-27; the ONLY change in each is
-- that substitution (plus an 'urgence' flag on the sheet rows). With seat_cap NULL
-- the result is identical to before.
-- ============================================================================

-- ---- loadq_board_all
CREATE OR REPLACE FUNCTION public.loadq_board_all()
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  with city as (
    select * from (values
      ('ottawa','Ottawa'),('montreal','Montréal'),('quebec','Québec'),
      ('toronto','Toronto'),('gatineau','Gatineau'),('laval','Laval'),
      ('kingston','Kingston')) as t(code, name)
  ),
  cars as (
    select z.id                                   as zone_id,
           z.name                                 as zone,
           z.address                              as address,
           coalesce(fc.name, initcap(z.region))   as from_city,
           coalesce(tc.name, initcap(q.destination_region)) as to_city,
           q.position, q.status, q.load_deadline,
           d.full_name                            as driver_name,
           v.make, v.model, v.year, v.color, public.loadq_cap_seats(v.seats, q.seat_cap) as seats,
           coalesce(q.seats_boarded,0)            as seats_boarded,
           coalesce(q.seats_locked,0)             as seats_taken,
           greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0) - coalesce(q.seats_locked,0), 0) as seats_left
      from public.queue_entries q
      join public.zones z    on z.id = q.zone_id
      left join city fc      on fc.code = z.region
      left join city tc      on tc.code = q.destination_region
      left join public.drivers  d on d.id = q.driver_id
      left join public.vehicles v on v.id = q.vehicle_id
     where q.status in ('waiting','loading')
       and q.left_zone_at is null
       and q.paused_at is null
  )
  select coalesce(json_agg(b order by b->>'from_city', b->>'to_city'), '[]'::json)
    from (
      select json_build_object(
               'zone_id',   zone_id,
               'zone',      zone,
               'address',   address,
               'from_city', from_city,
               'to_city',   to_city,
               'cars',      count(*),
               'seats_free',sum(seats_left),
               'loading',   count(*) filter (where status = 'loading'),
               'list',      json_agg(json_build_object(
                              'position', position, 'status', status,
                              'driver_name', driver_name,
                              'make', make, 'model', model, 'year', year,
                              'color', color, 'seats', seats,
                              'seats_boarded', seats_boarded,
                              'seats_taken', seats_taken,
                              'seats_left', seats_left)
                            order by position)
             ) as b
        from cars
       group by zone_id, zone, address, from_city, to_city
    ) s;
$function$;

-- ---- loadq_board_public
CREATE OR REPLACE FUNCTION public.loadq_board_public()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with city as (
    select * from (values
      ('ottawa','Ottawa'),('montreal','Montréal'),('quebec','Québec'),
      ('toronto','Toronto'),('gatineau','Gatineau'),('laval','Laval'),
      ('kingston','Kingston')) as t(code, name)
  ),
  cars as (
    select z.id as zone_id, z.name as zone, z.address,
           coalesce(fc.name, initcap(z.region)) as from_city,
           coalesce(tc.name, initcap(q.destination_region)) as to_city,
           q.position, q.status,
           -- "C. Arrey" — enough for a passenger to match the person at the car,
           -- not enough to index a roster of drivers.
           case when d.full_name is null or btrim(d.full_name) = '' then null
                else left(split_part(btrim(d.full_name), ' ', 1), 1) || '. ' ||
                     split_part(btrim(d.full_name), ' ',
                                array_length(string_to_array(btrim(d.full_name),' '),1))
           end as driver,
           v.make, v.model, v.year, v.color, public.loadq_cap_seats(v.seats, q.seat_cap) as seats,
           coalesce(q.seats_boarded,0) as seats_boarded,
           coalesce(q.seats_locked,0)  as seats_taken,
           greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0) - coalesce(q.seats_locked,0), 0) as seats_left
      from queue_entries q
      join zones z on z.id = q.zone_id
      left join city fc on fc.code = z.region
      left join city tc on tc.code = q.destination_region
      left join drivers  d on d.id = q.driver_id
      left join vehicles v on v.id = q.vehicle_id
     where q.status in ('waiting','loading')
       and q.left_zone_at is null and q.paused_at is null
  )
  select coalesce(json_agg(b order by b->>'from_city', b->>'to_city'), '[]'::json)
    from (
      select json_build_object(
               'zone_id', zone_id, 'zone', zone, 'address', address,
               'from_city', from_city, 'to_city', to_city,
               'cars', count(*), 'seats_free', sum(seats_left),
               'loading', count(*) filter (where status='loading'),
               'list', json_agg(json_build_object(
                          'position', position, 'status', status, 'driver', driver,
                          'make', make, 'model', model, 'year', year, 'color', color,
                          'seats', seats, 'seats_boarded', seats_boarded,
                          'seats_taken', seats_taken, 'seats_left', seats_left)
                        order by position)
             ) as b
        from cars group by zone_id, zone, address, from_city, to_city
    ) s;
$function$;

-- ---- loadq_passenger_board
CREATE OR REPLACE FUNCTION public.loadq_passenger_board(p_zone_id text, p_destination text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(row_to_json(c) order by c.position),'[]'::json) from (
    select qe.id as queue_entry_id, qe.position, qe.status, qe.load_deadline,
           d.id as driver_id, d.full_name as driver_name, d.avatar_url,
           d.rating_avg, d.rating_count, v.make, v.model, v.type, public.loadq_cap_seats(v.seats, qe.seat_cap) as seats, v.color, v.year,
           coalesce(qe.seats_locked,0) as seats_taken,
           coalesce(qe.seats_boarded,0) as seats_boarded,
           greatest(coalesce(qe.seats_locked,0) - coalesce(qe.seats_boarded,0),0) as seats_held,
           greatest(public.loadq_cap_seats(v.seats, qe.seat_cap) - coalesce(qe.seats_locked,0),0) as seats_left,
           null::timestamptz as next_hold_expires_at,
           coalesce(f.fare_cents,
             (select round(max(t.price_paid)*100)::int from public.trips t
               where t.zone_id=qe.zone_id and t.destination_region=qe.destination_region and t.price_paid is not null)
           ) as fare_cents
    from public.queue_entries qe
    join public.drivers d on d.id=qe.driver_id
    left join public.vehicles v on v.id=qe.vehicle_id
    left join public.loadq_route_fares f on f.zone_id=qe.zone_id and f.destination_region=qe.destination_region
    where qe.zone_id=p_zone_id and qe.destination_region=p_destination and qe.status in ('waiting','loading')
  ) c;
$function$;

-- ---- loadq_public_queue
CREATE OR REPLACE FUNCTION public.loadq_public_queue(p_route text DEFAULT 'ott-mtl'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_regions text[]; v_dest text; v_label text; v_price int; v_json json;
begin
  if p_route='mtl-que' then v_regions:=array['montreal']; v_dest:='quebec'; v_label:='Montréal → Québec'; v_price:=35;
  elsif p_route='ott-tor' then v_regions:=array['ottawa','gatineau']; v_dest:='toronto'; v_label:='Ottawa → Toronto'; v_price:=60;
  elsif p_route='mtl-tor' then v_regions:=array['montreal']; v_dest:='toronto'; v_label:='Montréal → Toronto'; v_price:=70;
  else v_regions:=array['ottawa','gatineau']; v_dest:='montreal'; v_label:='Ottawa → Montréal'; v_price:=30;
  end if;
  with q as (
    select qe.id, qe.position, qe.status,
      trim(split_part(d.full_name,' ',1) || ' ' || coalesce(left(nullif(split_part(d.full_name,' ',2),''),1)||'.','')) || case when qe.note is not null and qe.note<>'' then ' ('||qe.note||')' else '' end as name,
      v.make, v.model, v.color, public.loadq_cap_seats(v.seats, qe.seat_cap) as seats,
      (select count(*) from public.seat_claims sc where sc.queue_entry_id=qe.id and sc.status in ('pending','confirmed')) as claimed
    from public.queue_entries qe
    join public.drivers d on d.id=qe.driver_id
    join public.zones z on z.id=qe.zone_id
    left join public.vehicles v on v.id=qe.vehicle_id
    where z.region = any(v_regions) and qe.destination_region=v_dest and qe.status in ('waiting','loading','standby')
  )
  select json_build_object('route', v_label, 'price', v_price,
    'drivers', coalesce((select json_agg(json_build_object(
        'id', id, 'name', name, 'status', status, 'position', position,
        'car', nullif(trim(coalesce(color,'')||' '||coalesce(make,'')||' '||coalesce(model,'')),''),
        'seats_left', greatest(0, coalesce(seats,4) - claimed)   -- seats is already passenger-only now
      ) order by (status<>'loading'), position) from q), '[]'::json)
  ) into v_json;
  return v_json;
end $function$;

-- ---- loadq_my_trip
CREATE OR REPLACE FUNCTION public.loadq_my_trip()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select row_to_json(t) from (
    select tr.id as trip_id, tr.status, tr.seats, tr.pay_mode, tr.hold_expires_at,
           tr.destination_region, tr.zone_id, tr.price_paid,
           qe.id as queue_entry_id, qe.position, qe.status as car_status, qe.load_deadline,
           d.id as driver_id, d.full_name as driver_name, d.phone as driver_phone,
           d.interac_email as driver_interac_email, d.interac_phone as driver_interac_phone,
           d.rating_avg, d.avatar_url,
           v.make, v.model, v.plate, v.type, public.loadq_cap_seats(v.seats, qe.seat_cap) as vehicle_seats, v.color, v.year,
           z.name as zone_name, z.address as zone_address, z.latitude as zone_lat, z.longitude as zone_lng
    from public.trips tr
    join public.queue_entries qe on qe.id=tr.queue_entry_id
    join public.drivers d on d.id=tr.driver_id
    left join public.vehicles v on v.id=qe.vehicle_id
    left join public.zones z on z.id=tr.zone_id
    where tr.passenger_id=auth.uid() and tr.status in ('held','boarded')
    order by tr.created_at desc limit 1) t;
$function$;

-- ---- loadq_seat_open_pending
CREATE OR REPLACE FUNCTION public.loadq_seat_open_pending()
 RETURNS TABLE(id uuid, channel text, contact text, queue_entry_id uuid, destination_region text, driver_name text, seats_left integer, gone boolean, stale boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id, s.channel, s.contact, s.queue_entry_id,
         qe.destination_region, d.full_name as driver_name,
         greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - coalesce(qe.seats_locked,0), 0) as seats_left,
         (qe.status is null or qe.status not in ('waiting','loading')) as gone,
         (s.created_at < now() - interval '3 hours') as stale
  from public.loadq_seat_open_subs s
  join public.queue_entries qe on qe.id = s.queue_entry_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.drivers  d on d.id = qe.driver_id
  where s.notified_at is null;
$function$;

-- ---- loadq_reserve_seat
CREATE OR REPLACE FUNCTION public.loadq_reserve_seat(p_queue_entry_id uuid, p_seats integer DEFAULT 1)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare qe public.queue_entries; v public.vehicles; v_left int; v_trip uuid; v_hold timestamptz; v_fare numeric;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  select * into qe from public.queue_entries where id=p_queue_entry_id for update;
  if qe.id is null then raise exception 'car_not_found'; end if;
  if qe.status not in ('loading','waiting') then raise exception 'not_loading_car'; end if;
  select * into v from public.vehicles where id=qe.vehicle_id;
  v_left := coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - coalesce(qe.seats_locked,0);
  if p_seats < 1 or p_seats > v_left then raise exception 'seats_full'; end if;
  if exists(select 1 from public.trips where passenger_id=auth.uid() and queue_entry_id=p_queue_entry_id and status in ('held','boarded')) then
    raise exception 'already_reserved';
  end if;
  select coalesce(
    (select f.fare_cents::numeric/100 from public.loadq_route_fares f
       where f.zone_id=qe.zone_id and f.destination_region=qe.destination_region),
    (select max(t.price_paid) from public.trips t
       where t.zone_id=qe.zone_id and t.destination_region=qe.destination_region and t.price_paid is not null)
  ) into v_fare;
  if v_fare is null then raise exception 'route_not_priced'; end if;
  -- Loading car: 15-min no-show clock. Standby car: open hold until it loads.
  v_hold := case when qe.status = 'loading' then now() + interval '15 minutes' else null end;
  insert into public.trips (passenger_id, driver_id, zone_id, queue_entry_id, destination_region, seats, pay_mode, status, hold_expires_at, price_paid)
  values (auth.uid(), qe.driver_id, qe.zone_id, p_queue_entry_id, qe.destination_region, p_seats, 'on_board', 'held', v_hold, v_fare)
  returning id into v_trip;
  update public.queue_entries set seats_locked = coalesce(seats_locked,0) + p_seats where id=p_queue_entry_id;
  return json_build_object('trip_id',v_trip,'hold_expires_at',v_hold,'seats',p_seats,'seats_left',v_left-p_seats);
end $function$;

-- ---- loadq_update_reservation_seats
CREATE OR REPLACE FUNCTION public.loadq_update_reservation_seats(p_trip_id uuid, p_seats integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tr public.trips; qe public.queue_entries; v public.vehicles; v_delta int; v_avail int;
begin
  if auth.uid() is null then raise exception 'unauthenticated'; end if;
  if p_seats < 1 then raise exception 'min_one_seat'; end if;
  select * into tr from public.trips where id=p_trip_id and passenger_id=auth.uid() for update;
  if tr.id is null then raise exception 'trip_not_found'; end if;
  if tr.status <> 'held' then raise exception 'not_held'; end if;
  select * into qe from public.queue_entries where id=tr.queue_entry_id for update;
  select * into v from public.vehicles where id=qe.vehicle_id;
  v_delta := p_seats - tr.seats;
  v_avail := coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - coalesce(qe.seats_locked,0);
  if v_delta > v_avail then raise exception 'seats_full'; end if;
  update public.trips set seats=p_seats where id=tr.id;
  update public.queue_entries set seats_locked = greatest(0, coalesce(seats_locked,0) + v_delta) where id=qe.id;
  return json_build_object('trip_id',tr.id,'seats',p_seats,'seats_left', v_avail - v_delta);
end $function$;

-- ---- loadq_seat_open
CREATE OR REPLACE FUNCTION public.loadq_seat_open(p_entry uuid, p_seat_no integer, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_channel text DEFAULT 'point'::text, p_request uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_fare int; v_id uuid; v_ref text; v_taken int;
begin
  if not public.loadq_seat_may_manage(p_entry) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0) - 1, 0),
         coalesce((select f.fare_cents from loadq_route_fares f
                    where f.zone_id = q.zone_id and f.destination_region = q.destination_region), 0)
    into v_cap, v_fare
    from queue_entries q left join vehicles v on v.id = q.vehicle_id where q.id = p_entry;
  if v_cap = 0 then return json_build_object('ok', false, 'error', 'no_vehicle_on_entry'); end if;
  if p_seat_no < 1 or p_seat_no > v_cap then
    return json_build_object('ok', false, 'error', 'seat_out_of_range', 'capacity', v_cap); end if;
  if v_fare = 0 then
    return json_build_object('ok', false, 'error', 'no_fare_for_route'); end if;

  select count(*) into v_taken from loadq_seats
   where entry_id = p_entry and seat_no = p_seat_no and status <> 'released';
  if v_taken > 0 then return json_build_object('ok', false, 'error', 'seat_taken'); end if;

  v_ref := public.loadq_seat_reference();
  insert into loadq_seats(entry_id, seat_no, passenger_name, passenger_phone, request_id,
                          channel, status, fare_cents, fee_cents, reference, created_by)
  values (p_entry, p_seat_no, nullif(btrim(coalesce(p_name,'')),''),
          nullif(regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'),''),
          p_request, case when p_channel = 'app' then 'app' else 'point' end,
          'awaiting', v_fare, public.loadq_seat_fee_cents(), v_ref, auth.uid())
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id, 'reference', v_ref,
                           'fare_cents', v_fare, 'fee_cents', public.loadq_seat_fee_cents());
end $function$;

-- ---- loadq_seats_for_entry
CREATE OR REPLACE FUNCTION public.loadq_seats_for_entry(p_entry uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_seat_may_manage(p_entry)
    then json_build_object('ok', false, 'error', 'forbidden')
    else json_build_object(
      'ok', true,
      'entry_id', p_entry,
      'capacity', coalesce((select greatest(public.loadq_cap_seats(v.seats, q.seat_cap) - 1, 0) from queue_entries q
                              join vehicles v on v.id = q.vehicle_id where q.id = p_entry), 0),
      'fare_cents', coalesce((select f.fare_cents from queue_entries q
                                join loadq_route_fares f
                                  on f.zone_id = q.zone_id and f.destination_region = q.destination_region
                               where q.id = p_entry), 0),
      'fee_cents', public.loadq_seat_fee_cents(),
      'seats', coalesce((
        select json_agg(json_build_object(
                 'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name,
                 'phone', s.passenger_phone, 'channel', s.channel, 'method', s.method,
                 'status', s.status, 'fare_cents', s.fare_cents, 'fee_cents', s.fee_cents,
                 'reference', s.reference, 'paid_at', s.paid_at) order by s.seat_no)
          from loadq_seats s where s.entry_id = p_entry and s.status <> 'released'), '[]'::json))
  end
$function$;

-- ---- loadq_sheet
CREATE OR REPLACE FUNCTION public.loadq_sheet(p_zone text, p_dest text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x order by pos), '[]'::jsonb) from (
    select qe.position as pos,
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

-- ---- loadq_sheet_seats
CREATE OR REPLACE FUNCTION public.loadq_sheet_seats(p_zone text, p_dest text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public.loadq_can_write_list(p_zone)
    then json_build_object('ok', false, 'error', 'not_a_list_writer')
    else json_build_object('ok', true,
      'fee_cents', public.loadq_seat_fee_cents(),
      'cars', coalesce((
        select json_agg(json_build_object(
                 'entry_id', q.id,
                 'capacity', greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap), 0) - 1, 0),
                 'fare_cents', coalesce(f.fare_cents, 0),
                 'seats', coalesce((
                   select json_agg(json_build_object(
                            'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name,
                            'phone', s.passenger_phone, 'channel', s.channel,
                            'method', s.method, 'status', s.status,
                            'fare_cents', s.fare_cents, 'reference', s.reference,
                            'paid_at', s.paid_at) order by s.seat_no)
                     from loadq_seats s
                    where s.entry_id = q.id and s.status <> 'released'), '[]'::json)))
          from queue_entries q
          left join vehicles v on v.id = q.vehicle_id
          left join loadq_route_fares f
                 on f.zone_id = q.zone_id and f.destination_region = q.destination_region
         where q.zone_id = p_zone
           and coalesce(q.destination_region,'') = coalesce(p_dest,'')
           and q.status in ('waiting','loading')), '[]'::json))
  end
$function$;

-- ---- loadq_list_depart
CREATE OR REPLACE FUNCTION public.loadq_list_depart(p_entry uuid, p_seats integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_vehicle uuid;
        v_status text; v_name text; v_seats int; v_locked int; v_cap int; v_next jsonb;
        v_unpaid json;
begin
  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, qe.vehicle_id,
         qe.status, d.full_name, coalesce(p_seats, qe.seats_boarded, 0),
         coalesce(qe.seats_locked,0), greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)
    into v_zone, v_dest, v_pos, v_driver, v_vehicle, v_status, v_name, v_seats, v_locked, v_cap
  from public.queue_entries qe
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;

  -- Nobody leaves owing a fare. Collect it, or release the seat — both are one tap away.
  v_unpaid := public.loadq_entry_unpaid_seats(p_entry);
  if json_array_length(v_unpaid) > 0 then
    return jsonb_build_object('ok', false, 'error', 'unpaid_seats',
      'seats', v_unpaid,
      'detail', 'Encaissez ou libérez ces places avant le départ. / Collect or release these seats before departure.');
  end if;

  if p_seats is not null and p_seats < v_locked then
    return jsonb_build_object('ok',false,'error','below_reserved','reserved',v_locked); end if;
  if p_seats is not null and v_cap > 0 and p_seats > v_cap then
    return jsonb_build_object('ok',false,'error','over_capacity','capacity',v_cap); end if;

  if p_seats is not null then
    perform public.loadq_list_seats(p_entry, p_seats);
  end if;

  perform public.loadq_admin_depart(p_entry, v_seats);
  -- force: this is the human saying the car has gone, so the line may advance.
  perform public.loadq_sync_loader(v_zone, v_dest, true);
  -- the money is now frozen for this car: one payout, computed from paid seats only
  perform public.loadq_close_departure(p_entry);

  select jsonb_build_object('position', qe.position, 'name', d.full_name)
    into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'seats',v_seats,'reserved',v_locked,
    'now_loading',v_next,
    'receipt', public.loadq_departure_receipt(p_entry),
    'undo', jsonb_build_object('zone',v_zone,'dest',v_dest,'position',v_pos,
      'driver_id',v_driver,'vehicle_id',v_vehicle,'was_status',v_status,'seats',v_seats));
end $function$;

-- ---- loadq_list_seat_toggle
CREATE OR REPLACE FUNCTION public.loadq_list_seat_toggle(p_entry uuid, p_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_cap int; v_name text; v_map jsonb; v_states text[]; v_cur text; v_have int;
begin
  select qe.zone_id, greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - 1, 0), d.full_name,
         public.loadq_seat_map(qe.seat_states, qe.seats_boarded, qe.seats_locked,
                               greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0))
    into v_zone, v_cap, v_name, v_map
  from public.queue_entries qe
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  if p_index < 0 or p_index >= v_cap then
    return jsonb_build_object('ok',false,'error','no_such_seat','capacity',v_cap); end if;

  select array_agg(value #>> '{}' order by ordinality)
    into v_states from jsonb_array_elements(v_map) with ordinality;
  v_cur := v_states[p_index + 1];
  if v_cur = 'locked' then
    return jsonb_build_object('ok',false,'error','seat_reserved'); end if;
  if v_cur = 'disputed' then
    return jsonb_build_object('ok',false,'error','seat_disputed'); end if;

  v_states[p_index + 1] := case when v_cur = 'boarded' then 'empty' else 'boarded' end;
  v_have := (select count(*) from unnest(v_states) s where s in ('boarded','locked','disputed'));

  update public.queue_entries
     set seats_boarded = v_have, seat_states = to_jsonb(v_states)
   where id = p_entry;

  return jsonb_build_object('ok',true,'driver',v_name,'seats_boarded',v_have,
    'capacity',v_cap,'seat_states',to_jsonb(v_states));
end $function$;

-- ---- loadq_list_seats
CREATE OR REPLACE FUNCTION public.loadq_list_seats(p_entry uuid, p_seats integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_cap int; v_name text; v_locked int; v_map jsonb;
        v_states text[]; v_have int; i int;
begin
  select qe.zone_id, greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - 1, 0), d.full_name,
         coalesce(qe.seats_locked,0),
         public.loadq_seat_map(qe.seat_states, qe.seats_boarded, qe.seats_locked,
                               greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0))
    into v_zone, v_cap, v_name, v_locked, v_map
  from public.queue_entries qe
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  if p_seats < 0 then return jsonb_build_object('ok',false,'error','negative'); end if;
  if v_cap > 0 and p_seats > v_cap then
    return jsonb_build_object('ok',false,'error','over_capacity','capacity',v_cap); end if;
  -- A reserved seat is a booking, not a tally. The tablet may not undo one.
  if p_seats < v_locked then
    return jsonb_build_object('ok',false,'error','below_reserved','reserved',v_locked); end if;

  select array_agg(value #>> '{}' order by ordinality)
    into v_states from jsonb_array_elements(v_map) with ordinality;
  v_states := coalesce(v_states, '{}');

  -- top up from the front, release from the back — never touching 'locked'
  v_have := (select count(*) from unnest(v_states) s where s in ('boarded','locked','disputed'));
  i := 1;
  while v_have < p_seats and i <= array_length(v_states,1) loop
    if v_states[i] = 'empty' then v_states[i] := 'boarded'; v_have := v_have + 1; end if;
    i := i + 1;
  end loop;
  i := coalesce(array_length(v_states,1), 0);
  while v_have > p_seats and i >= 1 loop
    if v_states[i] = 'boarded' then v_states[i] := 'empty'; v_have := v_have - 1; end if;
    i := i - 1;
  end loop;

  update public.queue_entries
     set seats_boarded = v_have,
         seat_states = to_jsonb(v_states)
   where id = p_entry;

  return jsonb_build_object('ok',true,'driver',v_name,'seats_boarded',v_have,
    'capacity',v_cap,'reserved',v_locked,'seat_states',to_jsonb(v_states));
end $function$;

-- ---- loadq_seat_sync_entry
CREATE OR REPLACE FUNCTION public.loadq_seat_sync_entry(p_entry uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cap int; v_states text[]; v_cur jsonb; i int; v_locked int;
begin
  -- Passenger capacity excludes the driver's own seat, the same way loadq_list_seats does.
  select greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0) - 1, 0),
         public.loadq_seat_map(q.seat_states, q.seats_boarded, q.seats_locked,
                               greatest(coalesce(public.loadq_cap_seats(v.seats, q.seat_cap),0)-1, 0))
    into v_cap, v_cur
    from queue_entries q left join vehicles v on v.id = q.vehicle_id
   where q.id = p_entry;
  if v_cap is null or v_cap = 0 then return; end if;

  select array_agg(value #>> '{}' order by ordinality) into v_states
    from jsonb_array_elements(v_cur) with ordinality;
  v_states := coalesce(v_states, '{}');

  for i in 1..v_cap loop
    if i > coalesce(array_length(v_states,1),0) then v_states := v_states || 'empty'; end if;
    if exists (select 1 from loadq_seats s
                where s.entry_id = p_entry and s.seat_no = i and s.status <> 'released') then
      v_states[i] := 'locked';
    elsif v_states[i] = 'locked' then
      -- the lock came from a sheet seat that has since been released
      v_states[i] := 'empty';
    end if;   -- 'boarded' and 'disputed' are the driver's own marks; leave them alone
  end loop;

  v_locked := (select count(*) from unnest(v_states) s where s = 'locked');
  update queue_entries
     set seat_states = to_jsonb(v_states), seats_locked = v_locked
   where id = p_entry;
end $function$;
