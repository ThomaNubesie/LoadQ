-- Lot seats become the customer's trips (2026-11-29, Thomas: "when the customer downloads the app
-- through the link or on a later date the system should register the trip and allow for reviews").
--
-- loadq_seats rows die with their queue entry at the nightly clear, so every PAID lot seat is
-- copied to loadq_seat_trips (kept for good). It is attached to the customer's passenger account
-- by phone (last 10 digits) — at once if the account exists, or the moment one is created/updated
-- with that number. The customer then sees it in their trip history and is asked to rate the
-- driver (trip_kind 'seat' in loadq_submit_review / loadq_my_unrated_trips); the driver can rate
-- them back once they have an account.

create table if not exists public.loadq_seat_trips (
  id              uuid primary key default gen_random_uuid(),
  seat_id         uuid unique,
  entry_id        uuid,                       -- no FK: the entry is cleared nightly
  driver_id       uuid references public.drivers(id) on delete set null,
  zone_id         text,
  destination     text,
  seat_no         int,
  passenger_name  text,
  phone_digits    text,
  passenger_email text,
  passenger_id    uuid references public.passengers(id) on delete set null,
  fare_cents      int,
  method          text,
  reference       text,
  paid_at         timestamptz,
  departed_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists loadq_seat_trips_phone on public.loadq_seat_trips (phone_digits) where passenger_id is null;
create index if not exists loadq_seat_trips_passenger on public.loadq_seat_trips (passenger_id);
create index if not exists loadq_seat_trips_driver on public.loadq_seat_trips (driver_id);
alter table public.loadq_seat_trips enable row level security;   -- read through the functions below

-- 1) a seat that becomes paid is recorded as a trip
create or replace function public.loadq_seat_trip_record()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_digits text; q record;
begin
  if NEW.status <> 'paid' or OLD.status = 'paid' then return NEW; end if;
  v_digits := nullif(right(regexp_replace(coalesce(NEW.passenger_phone, ''), '\D', '', 'g'), 10), '');
  if v_digits is not null and length(v_digits) <> 10 then v_digits := null; end if;
  select zone_id, destination_region, driver_id into q from public.queue_entries where id = NEW.entry_id;
  insert into public.loadq_seat_trips (seat_id, entry_id, driver_id, zone_id, destination, seat_no, passenger_name,
    phone_digits, passenger_email, passenger_id, fare_cents, method, reference, paid_at)
  values (NEW.id, NEW.entry_id, q.driver_id, q.zone_id, q.destination_region, NEW.seat_no, NEW.passenger_name,
    v_digits, NEW.passenger_email,
    (select p.id from public.passengers p where v_digits is not null
       and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = v_digits order by p.created_at limit 1),
    NEW.fare_cents, NEW.method, coalesce(NEW.group_ref, NEW.reference), coalesce(NEW.paid_at, now()))
  on conflict (seat_id) do nothing;
  return NEW;
exception when others then return NEW;   -- never block a payment on bookkeeping
end $$;
drop trigger if exists loadq_seat_trip_record_trg on public.loadq_seats;
create trigger loadq_seat_trip_record_trg after update of status on public.loadq_seats
  for each row execute function public.loadq_seat_trip_record();

-- 2) the car leaves: stamp the departure on its paid seats
create or replace function public.loadq_seat_trip_departed()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if NEW.status = 'ended' and OLD.status <> 'ended' and coalesce(NEW.end_reason, '') like 'departed%' then
    update public.loadq_seat_trips set departed_at = now() where entry_id = NEW.id and departed_at is null;
  end if;
  return NEW;
exception when others then return NEW;
end $$;
drop trigger if exists loadq_seat_trip_departed_trg on public.queue_entries;
create trigger loadq_seat_trip_departed_trg after update of status on public.queue_entries
  for each row execute function public.loadq_seat_trip_departed();

-- 3) a passenger account with that phone (new or updated) picks up its past lot trips
create or replace function public.loadq_seat_trip_link_passenger()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_digits text := right(regexp_replace(coalesce(NEW.phone, ''), '\D', '', 'g'), 10);
begin
  if length(v_digits) = 10 then
    update public.loadq_seat_trips set passenger_id = NEW.id where phone_digits = v_digits and passenger_id is null;
  end if;
  return NEW;
exception when others then return NEW;
end $$;
drop trigger if exists loadq_seat_trip_link_trg on public.passengers;
create trigger loadq_seat_trip_link_trg after insert or update of phone on public.passengers
  for each row execute function public.loadq_seat_trip_link_passenger();

-- 4) the passenger's lot trips, shaped like their app trips (history screen)
create or replace function public.loadq_my_seat_trips(p_days int default null)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'passenger_id', t.passenger_id, 'driver_id', t.driver_id, 'zone_id', t.zone_id,
      'destination_region', t.destination, 'price_paid', round(t.fare_cents / 100.0, 2),
      'created_at', coalesce(t.departed_at, t.paid_at), 'status', 'departed', 'seats', 1, 'source', 'lot',
      'driver', jsonb_build_object('id', d.id, 'full_name', d.full_name, 'avatar_url', d.avatar_url))
    order by coalesce(t.departed_at, t.paid_at) desc), '[]'::jsonb)
  from public.loadq_seat_trips t left join public.drivers d on d.id = t.driver_id
  where auth.uid() is not null and t.passenger_id = auth.uid()
    and (p_days is null or coalesce(t.departed_at, t.paid_at) > now() - make_interval(days => p_days));
$$;
revoke all on function public.loadq_my_seat_trips(int) from public, anon;
grant execute on function public.loadq_my_seat_trips(int) to authenticated;

-- 5) reviews: trip_kind 'seat'
create or replace function public.loadq_submit_review(p_trip_ref uuid, p_trip_kind text, p_stars integer,
  p_tags text[] default '{}'::text[], p_text text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare me uuid := auth.uid(); rr record; v_ratee uuid; v_rater_role text; v_ratee_role text;
begin
  if p_stars < 1 or p_stars > 5 then return jsonb_build_object('ok',false,'error','bad_stars'); end if;
  if p_trip_kind='scheduled' then
    select passenger_id, driver_id into rr from public.loadq_ride_requests where id=p_trip_ref;
  elsif p_trip_kind='feeder' then
    select r.passenger_id, run.driver_id into rr
      from public.loadq_pickup_requests r left join public.loadq_pickup_runs run on run.id=r.run_id where r.id=p_trip_ref;
  elsif p_trip_kind='board' then
    select passenger_id, driver_id into rr from public.trips where id=p_trip_ref;
  elsif p_trip_kind='seat' then
    select passenger_id, driver_id into rr from public.loadq_seat_trips where id=p_trip_ref;
  else return jsonb_build_object('ok',false,'error','bad_kind'); end if;
  if rr.passenger_id is null and rr.driver_id is null then return jsonb_build_object('ok',false,'error','trip_not_found'); end if;

  if me = rr.passenger_id then v_rater_role:='passenger'; v_ratee_role:='driver'; v_ratee:=rr.driver_id;
  elsif me = rr.driver_id then v_rater_role:='driver'; v_ratee_role:='passenger'; v_ratee:=rr.passenger_id;
  else return jsonb_build_object('ok',false,'error','not_your_trip'); end if;
  if v_ratee is null then return jsonb_build_object('ok',false,'error','no_counterparty'); end if;

  insert into public.loadq_reviews (trip_ref, trip_kind, rater_id, rater_role, ratee_id, ratee_role, stars, tags, review_text)
  values (p_trip_ref, p_trip_kind, me, v_rater_role, v_ratee, v_ratee_role, p_stars, coalesce(p_tags,'{}'), nullif(trim(coalesce(p_text,'')),''))
  on conflict (trip_ref, rater_id) do update set stars=excluded.stars, tags=excluded.tags, review_text=excluded.review_text, created_at=now();

  perform public._loadq_recompute_rating(v_ratee, v_ratee_role);
  return jsonb_build_object('ok',true);
end $function$;

-- 6) "rate your trip" prompts: lot trips too. Reviewable once the car has left (or 3 h after
--    payment if nobody marked the departure), for 30 days — a customer may sign up days later.
create or replace function public.loadq_my_unrated_trips()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select r.id as trip_ref, 'scheduled' as trip_kind, 'driver' as rate_role,
           (select full_name from drivers d where d.id=r.driver_id) as counterparty,
           r.origin_address as origin, r.dest_address as dropoff, r.completed_at as created_at
    from public.loadq_ride_requests r
    where r.kind='scheduled' and r.status='completed' and r.passenger_id=auth.uid()
      and r.driver_id is not null and r.completed_at > now() - interval '3 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=r.id and v.rater_id=auth.uid())
    union all
    select r.id, 'scheduled', 'passenger',
           (select full_name from passengers p where p.id=r.passenger_id),
           r.origin_address, r.dest_address, r.completed_at
    from public.loadq_ride_requests r
    where r.kind='scheduled' and r.status='completed' and r.driver_id=auth.uid()
      and r.passenger_id is not null and r.completed_at > now() - interval '3 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=r.id and v.rater_id=auth.uid())
    union all
    select r.id, 'feeder', 'driver',
           (select full_name from drivers d where d.id=run.driver_id),
           r.pickup_address, run.loading_zone_id, coalesce(r.picked_up_at, run.departed_at)
    from public.loadq_pickup_requests r join public.loadq_pickup_runs run on run.id=r.run_id
    where r.status='dropped' and r.passenger_id=auth.uid() and run.driver_id is not null
      and coalesce(r.picked_up_at, run.departed_at) > now() - interval '3 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=r.id and v.rater_id=auth.uid())
    union all
    select r.id, 'feeder', 'passenger',
           (select full_name from passengers p where p.id=r.passenger_id),
           r.pickup_address, run.loading_zone_id, coalesce(r.picked_up_at, run.departed_at)
    from public.loadq_pickup_requests r join public.loadq_pickup_runs run on run.id=r.run_id
    where r.status='dropped' and run.driver_id=auth.uid() and r.passenger_id is not null
      and coalesce(r.picked_up_at, run.departed_at) > now() - interval '3 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=r.id and v.rater_id=auth.uid())
    union all
    -- lot seat: the customer rates the driver
    select t.id, 'seat', 'driver', (select full_name from drivers d where d.id=t.driver_id),
           initcap(split_part(t.zone_id, '-', 1)), coalesce((select name from destinations where code=t.destination), t.destination),
           coalesce(t.departed_at, t.paid_at)
    from public.loadq_seat_trips t
    where t.passenger_id=auth.uid() and t.driver_id is not null
      and (t.departed_at is not null or t.paid_at < now() - interval '3 hours')
      and coalesce(t.departed_at, t.paid_at) > now() - interval '30 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=t.id and v.rater_id=auth.uid())
    union all
    -- lot seat: the driver rates a customer who has an account
    select t.id, 'seat', 'passenger', (select full_name from passengers p where p.id=t.passenger_id),
           initcap(split_part(t.zone_id, '-', 1)), coalesce((select name from destinations where code=t.destination), t.destination),
           coalesce(t.departed_at, t.paid_at)
    from public.loadq_seat_trips t
    where t.driver_id=auth.uid() and t.passenger_id is not null
      and (t.departed_at is not null or t.paid_at < now() - interval '3 hours')
      and coalesce(t.departed_at, t.paid_at) > now() - interval '3 days'
      and not exists (select 1 from public.loadq_reviews v where v.trip_ref=t.id and v.rater_id=auth.uid())
  ) x;
$function$;

-- 7) BUG FIX found by the test above: loadq_list_depart (the tablet's "Rayer") is writer-gated,
--    but it calls loadq_admin_depart, which only allowed ADMINS — so a writer (Dolly, Yannick Kid,
--    Symplice, Dieudonné) marking a car departed got "not authorized". Writers of that lot may now.
create or replace function public.loadq_admin_depart(p_entry_id uuid, p_seats integer default null)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare r public.queue_entries;
begin
  select * into r from public.queue_entries where id = p_entry_id;
  if r.id is null then raise exception 'entry not found'; end if;
  if not (public.loadq_is_admin() or public.loadq_can_write_list(r.zone_id)) then raise exception 'not authorized'; end if;
  insert into public.loading_history (driver_id, zone_id, destination_region, vehicle_id, load_start_at, ended_at, end_reason, seats_filled)
  values (r.driver_id, r.zone_id, r.destination_region, r.vehicle_id, r.load_start_at, now(), 'departed', coalesce(p_seats,0));
  update public.queue_entries
     set status='ended', end_reason='departed', seats_boarded=coalesce(p_seats, seats_boarded)
   where id = p_entry_id;
  update public.trips set status='departed' where queue_entry_id = p_entry_id and status in ('held','boarded');
  perform public.loadq_sync_loader(r.zone_id, r.destination_region);  -- next front car becomes the loader
end; $function$;
