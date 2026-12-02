-- Thomas 2026-12-02: "go 1 2 4, receipts 3 at 9:00".
-- (4) Seats and departure records survive the midnight purge.
--     queue-close-watchdog deletes every queue_entries row at zone-local midnight; loadq_seats and
--     loadq_payouts were FK ON DELETE CASCADE, so all seats (names, phones, emails, packages) and
--     all departure records vanished every night. Now: each seat keeps its own copy of the car
--     (entry_ref, driver, zone, destination, vehicle), payouts keep entry_ref, and the FKs are
--     ON DELETE SET NULL. History readers use the copies.
-- (1) Departing from the app (loadq_admin_depart) records the departure (loadq_close_departure),
--     so the receipt goes out whichever button sent the car. The tablet already did.
-- (2) A receipt to a number Twilio rejects (400) is not retried every 2 minutes forever:
--     attempts are counted, a 400 stops at once, anything else stops after 5.
-- (3) loadq_trip_receipt_for(ref): a receipt built from loadq_seat_trips (the seat itself is gone),
--     for the catch-up send of 2026-12-02 09:00.

-- ── 4. seat / payout history ───────────────────────────────────────────────────────────────
alter table public.loadq_seats add column if not exists entry_ref uuid;
alter table public.loadq_seats add column if not exists driver_id uuid;
alter table public.loadq_seats add column if not exists zone_id text;
alter table public.loadq_seats add column if not exists destination text;
alter table public.loadq_seats add column if not exists vehicle_id uuid;
alter table public.loadq_payouts add column if not exists entry_ref uuid;

create or replace function public.loadq_seats_snapshot()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare q record;
begin
  if NEW.entry_id is not null then
    NEW.entry_ref := coalesce(NEW.entry_ref, NEW.entry_id);
    if NEW.driver_id is null or NEW.zone_id is null then
      select driver_id, zone_id, destination_region, vehicle_id into q from public.queue_entries where id = NEW.entry_id;
      NEW.driver_id := coalesce(NEW.driver_id, q.driver_id);
      NEW.zone_id := coalesce(NEW.zone_id, q.zone_id);
      NEW.destination := coalesce(NEW.destination, q.destination_region);
      NEW.vehicle_id := coalesce(NEW.vehicle_id, q.vehicle_id);
    end if;
  end if;
  return NEW;
end $$;
drop trigger if exists loadq_seats_snapshot_trg on public.loadq_seats;
create trigger loadq_seats_snapshot_trg before insert on public.loadq_seats
  for each row execute function public.loadq_seats_snapshot();

create or replace function public.loadq_payouts_snapshot()
returns trigger language plpgsql as $$
begin
  if NEW.entry_id is not null then NEW.entry_ref := coalesce(NEW.entry_ref, NEW.entry_id); end if;
  return NEW;
end $$;
drop trigger if exists loadq_payouts_snapshot_trg on public.loadq_payouts;
create trigger loadq_payouts_snapshot_trg before insert on public.loadq_payouts
  for each row execute function public.loadq_payouts_snapshot();

-- the car may now be updated with a new vehicle before seats are sold: keep the seat's copy current
-- while the car still exists (loadq_sheet_vehicle_use refuses once seats are sold anyway).

-- backfill (none today, the purge emptied both tables; kept for safety)
update public.loadq_seats s set entry_ref = s.entry_id, driver_id = q.driver_id, zone_id = q.zone_id,
       destination = q.destination_region, vehicle_id = q.vehicle_id
  from public.queue_entries q where q.id = s.entry_id and s.entry_ref is null;
update public.loadq_payouts set entry_ref = entry_id where entry_ref is null and entry_id is not null;

alter table public.loadq_seats alter column entry_id drop not null;
alter table public.loadq_seats drop constraint if exists loadq_seats_entry_id_fkey;
alter table public.loadq_seats add constraint loadq_seats_entry_id_fkey
  foreign key (entry_id) references public.queue_entries(id) on delete set null;
alter table public.loadq_payouts alter column entry_id drop not null;
alter table public.loadq_payouts drop constraint if exists loadq_payouts_entry_id_fkey;
alter table public.loadq_payouts add constraint loadq_payouts_entry_id_fkey
  foreign key (entry_id) references public.queue_entries(id) on delete set null;
create index if not exists loadq_seats_entry_ref_idx on public.loadq_seats (entry_ref);
create index if not exists loadq_payouts_entry_ref_idx on public.loadq_payouts (entry_ref);

-- ── 2. receipt attempts ────────────────────────────────────────────────────────────────────
alter table public.loadq_seats add column if not exists receipt_attempts int not null default 0;
alter table public.loadq_seats add column if not exists receipt_error text;

create or replace function public.loadq_seat_receipt_failed(p_seat uuid, p_error text)
returns void language sql security definer set search_path to 'public' as $$
  update public.loadq_seats
     set receipt_attempts = case when coalesce(p_error, '') like 'twilio_400%' then 99 else receipt_attempts + 1 end,
         receipt_error = left(p_error, 80), updated_at = now()
   where id = p_seat and receipt_sent_at is null;
$$;
revoke all on function public.loadq_seat_receipt_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.loadq_seat_receipt_failed(uuid, text) to service_role;

-- receipts due: joined on entry_ref (survives the purge) and stops after 5 attempts / a 400
create or replace function public.loadq_seat_receipts_due(p_limit integer default 50)
 returns json language sql stable security definer set search_path to 'public' as $function$
  select coalesce((
    select json_agg(x order by x->>'departed_at')
      from (
        select json_build_object(
                 'seat_id', s.id, 'reference', coalesce(s.group_ref, s.reference),
                 'group_key', coalesce(s.group_ref,
                    coalesce(s.entry_ref::text, '') || ':' || coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''),'\D','','g'),10),''), s.id::text)),
                 'name', s.passenger_name, 'phone', s.passenger_phone,
                 'email', coalesce(s.passenger_email, c.raw #>> '{customer_details,email}'),
                 'seat_no', s.seat_no, 'method', s.method,
                 'rate_cents', s.fare_cents,
                 'surcharge_cents', public.loadq_setting_int('city_trip_fee_cents', 12)
                                  + public.loadq_setting_int('city_accessibility_surcharge_cents', 12),
                 'fare_cents', s.fare_cents,
                 'departed_at', p.departed_at, 'paid_at', s.paid_at,
                 'zone', p.zone_id, 'destination', p.destination,
                 'duration_minutes', p.duration_minutes, 'distance_km', p.distance_km,
                 'driver', p.driver_name,
                 'driver_first', split_part(btrim(coalesce(p.driver_name,'')), ' ', 1),
                 'vehicle', p.vehicle_desc, 'plate', p.plate) as x
          from loadq_seats s
          join loadq_payouts p on p.entry_ref = s.entry_ref
          left join loadq_card_inbound c on c.seat_id = s.id and c.status = 'succeeded'
         where s.status = 'paid' and s.receipt_sent_at is null and s.receipt_attempts < 5
           and p.departed_at is not null and p.departed_at > now() - interval '7 days'
         limit p_limit) y), '[]'::json)
$function$;

-- ── 1. the app's depart records the departure too ──────────────────────────────────────────
create or replace function public.loadq_admin_depart(p_entry_id uuid, p_seats integer default null::integer)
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
  -- 2026-12-02: record the departure (payout + receipt trigger) whenever the car carried seats.
  -- Idempotent: loadq_list_depart calls loadq_close_departure again and gets "already".
  if exists (select 1 from public.loadq_seats s where s.entry_id = p_entry_id and s.status <> 'released') then
    perform public.loadq_close_departure(p_entry_id);
  end if;
end; $function$;

-- ── history readers use the seat's own copy ────────────────────────────────────────────────
create or replace function public.loadq_lead_trips(p_driver uuid default null, p_days int default 30, p_q text default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_d text;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  v_d := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return json_build_object('ok', true, 'trips', coalesce((
    select json_agg(t order by t.at desc) from (
      select s.entry_ref as entry_id, d.full_name as driver, d.phone as driver_phone,
             coalesce(max(p.vehicle_desc || coalesce(' ' || p.plate, '')), max(concat_ws(' ', ve.make, ve.model, ve.plate))) as car,
             max(s.zone_id) as zone_id, coalesce(max(z.name), max(s.zone_id)) as zone_name, max(s.destination) as destination,
             coalesce(max(q.status), 'ended') as status,
             coalesce(max(p.departed_at), max(q.load_start_at), min(s.created_at)) as at,
             json_agg(json_build_object('seat_no', s.seat_no, 'kind', s.kind, 'name', s.passenger_name,
               'phone', s.passenger_phone, 'email', s.passenger_email,
               'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
               'status', s.status, 'method', s.method, 'fare_cents', s.fare_cents, 'reference', coalesce(s.group_ref, s.reference),
               'created_at', s.created_at) order by s.seat_no) as seats
        from loadq_seats s
        join drivers d on d.id = s.driver_id
        left join queue_entries q on q.id = s.entry_id
        left join loadq_payouts p on p.entry_ref = s.entry_ref
        left join vehicles ve on ve.id = s.vehicle_id
        left join zones z on z.id = s.zone_id
       where s.status <> 'released' and s.entry_ref is not null
         and s.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)))
         and (p_driver is null or s.driver_id = p_driver)
       group by s.entry_ref, d.full_name, d.phone
      having v_q is null or bool_or(
               d.full_name ilike '%'||v_q||'%' or s.passenger_name ilike '%'||v_q||'%' or s.recipient_name ilike '%'||v_q||'%'
            or s.passenger_email ilike '%'||v_q||'%'
            or (v_d is not null and length(v_d) >= 3 and (regexp_replace(coalesce(s.passenger_phone,''),'\D','','g') like '%'||v_d||'%'
                 or regexp_replace(coalesce(s.recipient_phone,''),'\D','','g') like '%'||v_d||'%'
                 or regexp_replace(coalesce(d.phone,''),'\D','','g') like '%'||v_d||'%')))
       limit 300) t), '[]'::json));
end $$;

create or replace function public.loadq_lead_clients(p_q text default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_d text;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  v_d := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return json_build_object('ok', true, 'clients', coalesce((
    select json_agg(c order by c.last_trip desc nulls last) from (
      select k.person,
             (array_agg(s.passenger_name order by s.created_at desc))[1] as name,
             (array_agg(s.passenger_phone order by s.created_at desc) filter (where s.passenger_phone is not null))[1] as phone,
             (array_agg(s.passenger_email order by s.created_at desc) filter (where s.passenger_email is not null))[1] as email,
             min(s.created_at) as first_trip, max(s.created_at) as last_trip,
             count(distinct s.entry_ref) as trips, count(*) as seats,
             count(*) filter (where s.status = 'paid') as paid_seats,
             coalesce(sum(s.fare_cents) filter (where s.status = 'paid'), 0) as paid_cents,
             string_agg(distinct coalesce(z.name, s.zone_id) || ' → ' || coalesce(s.destination, '?'), ' · ') as routes,
             count(*) filter (where s.receipt_sent_at is not null) as receipts,
             coalesce(sum(s.receipt_clicks), 0) as clicks,
             min(s.receipt_clicked_at) as first_click,
             min(s.app_installed_at) as installed_at,
             (max(s.paid_at) + interval '2 years')::date as contactable_until
        from public.loadq_seats s
        left join public.zones z on z.id = s.zone_id
        cross join lateral (select coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''), '\D', '', 'g'), 10), ''),
                                            'nom:' || lower(btrim(coalesce(s.passenger_name, '?')))) as person) k
       where s.channel = 'point' and coalesce(s.kind, 'passenger') = 'passenger' and s.status <> 'released'
       group by k.person
      having v_q is null or bool_or(s.passenger_name ilike '%'||v_q||'%' or s.passenger_email ilike '%'||v_q||'%'
             or (v_d is not null and length(v_d) >= 3 and regexp_replace(coalesce(s.passenger_phone,''),'\D','','g') like '%'||v_d||'%'))
    ) c), '[]'::json));
end $$;

-- ── 3. receipt from the trip record (seat gone) ────────────────────────────────────────────
create or replace function public.loadq_trip_receipt_for(p_ref text)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object(
           'seat_id', t.seat_id, 'reference', t.reference, 'group_key', t.reference,
           'name', t.passenger_name, 'phone', t.phone_digits, 'email', t.passenger_email,
           'seat_no', t.seat_no, 'method', t.method, 'rate_cents', t.fare_cents, 'fare_cents', t.fare_cents,
           'departed_at', coalesce(t.departed_at, t.paid_at), 'paid_at', t.paid_at,
           'zone', t.zone_id, 'destination', t.destination,
           'driver', d.full_name, 'driver_first', split_part(btrim(coalesce(d.full_name,'')), ' ', 1),
           'vehicle', null, 'plate', null) order by t.seat_no), '[]'::json)
    from public.loadq_seat_trips t left join public.drivers d on d.id = t.driver_id
   where t.reference = p_ref
$$;
revoke all on function public.loadq_trip_receipt_for(text) from public, anon, authenticated;
grant execute on function public.loadq_trip_receipt_for(text) to service_role;
