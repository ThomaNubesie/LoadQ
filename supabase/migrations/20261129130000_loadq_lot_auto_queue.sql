-- Queue by GPS arrival (Thomas, 2026-11-29): "with time stamps on arrival on a particular lot
-- drivers should be queued in order, so the automatic placement is not needed".
--   * A verified driver (not blocked, with a car, not on any line) whose phone has kept them at a
--     lot for 5 minutes is added to that lot's line, at the end, with joined_at = their ARRIVAL
--     time; arrivals processed together keep arrival order.
--   * One automatic add per visit: a driver who departs or is marked absent while still at the lot
--     is not put back.
--   * Never during raffle hours at that lot (check-in opens → draw ends).
--   * Lots and their line: loadq_lot_auto_queue (seeded with the four lots that ran a line in the
--     last 30 days). Switch: loadq_settings 'lot_auto_queue_enabled' (OFF until "go"); turning it
--     on also stops the old 2.5 h return placement (cron job loadq_post_due_returns + the
--     departed→Montréal trigger) — see loadq_lot_auto_queue_start().

create table if not exists public.loadq_lot_auto_queue (
  zone_id     text primary key,
  destination text not null,
  enabled     boolean not null default true
);
alter table public.loadq_lot_auto_queue enable row level security;
insert into public.loadq_lot_auto_queue (zone_id, destination) values
  ('montreal-berri-uquam-metro-station-sainte-catheri', 'ottawa'),
  ('montreal-burger-king', 'ottawa'),
  ('ottawa-universal-grocery', 'montreal'),
  ('quebec-shell-laurier', 'montreal')
on conflict (zone_id) do nothing;

alter table public.loadq_lot_visits add column if not exists queued_at timestamptz;
alter table public.loadq_lot_visits add column if not exists queued_entry_id uuid;

insert into public.loadq_settings (key, value)
select 'lot_auto_queue_enabled', 'false'
where not exists (select 1 from public.loadq_settings where key = 'lot_auto_queue_enabled');

create or replace function public.loadq_lot_auto_queue_tick()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v record; c public.loadq_raffle_config; d public.drivers; veh uuid; pos int; eid uuid; added jsonb := '[]'::jsonb; svc date;
begin
  if lower(coalesce(public.loadq_setting('lot_auto_queue_enabled'), 'false')) <> 'true' then return added; end if;
  for v in
    select lv.*, q.destination
      from public.loadq_lot_visits lv join public.loadq_lot_auto_queue q on q.zone_id = lv.zone_id and q.enabled
     where lv.left_at is null and lv.queued_at is null
       and lv.arrived_at <= now() - interval '5 minutes' and lv.last_seen_at > now() - interval '10 minutes'
     order by lv.arrived_at
  loop
    -- raffle hours at this lot: the raffle sets the order
    select * into c from public.loadq_raffle_config where zone_id = v.zone_id and enabled and not test_mode;
    if c.zone_id is not null then
      svc := (now() at time zone c.timezone)::date;
      if now() >= (svc + c.checkin_opens_local) at time zone c.timezone and now() < (svc + c.draw_at_local) at time zone c.timezone then
        continue; end if;
    end if;
    -- already on a line (added by a writer, the raffle, or themselves): nothing to do for this visit
    if exists (select 1 from public.queue_entries where driver_id = v.driver_id and status <> 'ended') then
      update public.loadq_lot_visits set queued_at = now() where id = v.id; continue; end if;
    select * into d from public.drivers where id = v.driver_id;
    if not coalesce(d.verified, false) or coalesce(d.blocked, false) then continue; end if;
    veh := coalesce((select dv.vehicle_id from public.loadq_driver_default_vehicle dv where dv.driver_id = d.id),
                    (select x.id from public.vehicles x where x.driver_id = d.id and x.is_active order by x.created_at limit 1));
    if veh is null then continue; end if;

    select coalesce(max(position), 0) + 1 into pos from public.queue_entries
     where zone_id = v.zone_id and destination_region = v.destination and status in ('waiting','loading','standby','paused');
    insert into public.queue_entries (zone_id, driver_id, vehicle_id, position, status, destination_region,
                                      seats_boarded, seats_locked, seat_states, joined_at)
    values (v.zone_id, d.id, veh, pos, 'waiting', v.destination, 0, 0, '[]'::jsonb, v.arrived_at)
    returning id into eid;
    update public.loadq_lot_visits set queued_at = now(), queued_entry_id = eid where id = v.id;
    perform public.loadq_log(v.zone_id, v.destination, 'auto_arrival', d.id, null, null, pos, null, false,
      'arrivé ' || to_char(v.arrived_at at time zone 'America/Toronto', 'HH24:MI'));
    perform public.loadq_sync_loader(v.zone_id, v.destination);
    added := added || jsonb_build_object('driver', d.full_name, 'zone', v.zone_id, 'position', pos);
  end loop;
  return added;
end $$;
revoke all on function public.loadq_lot_auto_queue_tick() from public, anon, authenticated;
select cron.schedule('loadq-lot-auto-queue', '* * * * *', $$select public.loadq_lot_auto_queue_tick()$$);

-- Start: switch on arrival queuing AND stop the old 2.5 h return placement, together.
create or replace function public.loadq_lot_auto_queue_start()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  update public.loadq_settings set value = 'true' where key = 'lot_auto_queue_enabled';
  perform cron.unschedule(jobid) from cron.job where command ilike '%loadq_post_due_returns%';
  execute 'drop trigger if exists loadq_sync_departed_to_montreal_trg on public.queue_entries';
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.loadq_lot_auto_queue_start() from public, anon, authenticated;
