-- GPS arrival → invitation push instead of automatic adding (Thomas, 2026-12-17, wording approved).
CREATE OR REPLACE FUNCTION public.loadq_lot_auto_queue_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v record; c public.loadq_raffle_config; d public.drivers; added jsonb := '[]'::jsonb; svc date;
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
    -- 2026-12-17 (Thomas: Dieudonné was put on the line without pressing Join): no automatic adding any more. The driver
    -- gets ONE push per visit (wording approved) and joins himself from the queue screen. Logged 'auto_offer'.
    perform public.loadq_push_driver(d.id,
      'Vous êtes au lot ' || coalesce((select z.name from public.zones z where z.id = v.zone_id), '') || ' / You''re at '
        || coalesce((select z.name from public.zones z where z.id = v.zone_id), ''),
      'Rejoindre la file vers ' || coalesce((select ds.name from public.destinations ds where ds.code = v.destination), initcap(v.destination))
        || ' ? Touchez pour ouvrir la file. / Join the line to '
        || coalesce((select ds.name from public.destinations ds where ds.code = v.destination), initcap(v.destination)) || '? Tap to open the line.',
      jsonb_build_object('type', 'join_offer', 'route', '/(app)/queue', 'zone_id', v.zone_id, 'destination', v.destination));
    update public.loadq_lot_visits set queued_at = now() where id = v.id;
    perform public.loadq_log(v.zone_id, v.destination, 'auto_offer', d.id, null, null, null, null, false,
      'arrivé ' || to_char(v.arrived_at at time zone 'America/Toronto', 'HH24:MI') || ' · invitation à rejoindre envoyée');
    added := added || jsonb_build_object('driver', d.full_name, 'zone', v.zone_id, 'offered', true);
  end loop;
  return added;
end $function$;
