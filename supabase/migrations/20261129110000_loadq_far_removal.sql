-- 100 km rule (Thomas, 2026-11-29): a driver whose LIVE GPS puts them more than 100 km from the lot
-- of the line they are on is removed at once, and told by push + text.
--   * Return trips are exempt until they arrive (at most 4 h): a driver auto-placed on a Montréal line by the
--     return schedule (loadq_post_due_returns) is left alone until a fix puts them within 100 km of
--     that lot (near_lot_at); after that, going beyond 100 km removes them like anyone else.
--   * Only a fresh fix counts (the check runs on each position the app sends) — never an old one.
--   * A car with passengers aboard or a paid seat is never removed (that is a departure).
-- Switched by loadq_settings 'far_removal_enabled' — OFF until Thomas approves the text.

alter table public.queue_entries add column if not exists near_lot_at timestamptz;
-- marks an entry created by the return schedule (set by loadq_post_due_returns from now on)
alter table public.queue_entries add column if not exists return_trip boolean not null default false;

-- tonight's existing return entries: on a Montréal line, not added by a writer, with a return
-- posted for that driver in the last 24 h
update public.queue_entries qe set return_trip = true
 where qe.status in ('waiting','loading','standby','paused') and qe.zone_id like 'montreal-%' and qe.added_by is null
   and exists (select 1 from public.loadq_return_schedule r where r.driver_id = qe.driver_id and r.posted
                 and r.created_at > now() - interval '24 hours');

create or replace function public.loadq_post_due_returns()
returns void language plpgsql security definer set search_path to 'public' as $function$
declare r record; z text; v uuid;
begin
  for r in select * from public.loadq_return_schedule where not posted and due_at <= now() order by due_at loop
    z := coalesce((select zone_id from public.loadq_return_zone where driver_id=r.driver_id),
                  'montreal-berri-uquam-metro-station-sainte-catheri');
    if not exists(select 1 from public.queue_entries where zone_id=z and destination_region='ottawa'
                  and driver_id=r.driver_id and status in ('loading','waiting','standby')) then
      select id into v from public.vehicles where driver_id=r.driver_id order by is_active desc nulls last limit 1;
      insert into public.queue_entries (zone_id, driver_id, vehicle_id, destination_region, status, position, return_trip)
      values (z, r.driver_id, v, 'ottawa', 'waiting', 500, true);  -- autoheal appends to end
    end if;
    update public.loadq_return_schedule set posted = true where id = r.id;
  end loop;
end $function$;

insert into public.loadq_settings (key, value)
select 'far_removal_enabled', 'false'
where not exists (select 1 from public.loadq_settings where key = 'far_removal_enabled');

create or replace function public.loadq__far_check(p_driver uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
declare e record; km double precision; v_key text; v_phone text; v_return boolean; v_body text;
begin
  for e in
    select qe.*, z.latitude zlat, z.longitude zlng, z.name zname
      from public.queue_entries qe join public.zones z on z.id = qe.zone_id
     where qe.driver_id = p_driver and qe.status in ('waiting', 'loading', 'standby', 'paused')
       and z.latitude is not null
  loop
    km := public.loadq__dist_m(p_lat, p_lng, e.zlat, e.zlng) / 1000.0;
    if km <= 100 then
      if e.near_lot_at is null then update public.queue_entries set near_lot_at = now() where id = e.id; end if;
      continue;
    end if;
    if lower(coalesce(public.loadq_setting('far_removal_enabled'), 'false')) <> 'true' then continue; end if;

    -- return trip still on its way: exempt until it has been within 100 km of this lot
    -- (at most 4 h after being placed on the return line — the drive is ~2.5 h; a driver who
    --  never went is then treated like anyone else)
    if e.return_trip and e.near_lot_at is null and e.joined_at > now() - interval '4 hours' then continue; end if;

    -- never remove a car that has passengers or paid seats
    if coalesce(e.seats_boarded, 0) > 0 or exists (select 1 from public.loadq_seats s where s.entry_id = e.id and s.status = 'paid') then
      continue; end if;

    update public.queue_entries set status = 'ended', end_reason = 'too_far', load_start_at = null, load_deadline = null
     where id = e.id and status <> 'ended';
    if not found then continue; end if;
    perform public.loadq_log(e.zone_id, e.destination_region, 'too_far', e.driver_id, null, e.position, null, null, false,
      round(km)::text || ' km');
    if e.status = 'loading' then perform public.loadq_sync_loader(e.zone_id, e.destination_region, true); end if;

    perform public.loadq_push_driver(e.driver_id,
      'Retiré de la file · Removed from the line',
      format('Vous êtes à plus de 100 km de %s — retiré de la file. Rejoignez-la à votre retour. / You are more than 100 km from %s — removed from the line. Rejoin when you are back.', e.zname, e.zname),
      jsonb_build_object('type', 'too_far', 'zone', e.zone_id));

    select phone into v_phone from public.drivers where id = e.driver_id;
    if length(right(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), 10)) = 10 then
      v_body := format('LOADQ : vous êtes à plus de 100 km de %s — vous avez été retiré de la file. Rejoignez-la à votre retour.%sLOADQ: you are more than 100 km from %s — you were removed from the line. Rejoin when you are back.',
                       e.zname, E'\n\n', e.zname);
      select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
      perform net.http_post(
        url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-send-sms',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
        body := jsonb_build_object('to', '+1' || right(regexp_replace(v_phone, '\D', '', 'g'), 10), 'body', v_body, 'kind', 'too_far'));
    end if;
  end loop;
exception when others then return;   -- never break a location update
end $$;
revoke all on function public.loadq__far_check(uuid, double precision, double precision) from public, anon, authenticated;

-- run on every position the app sends (after the lot-visit log)
create or replace function public.loadq__lot_visit_track_and_far(p_driver uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.loadq__lot_visit_track(p_driver, p_lat, p_lng);
  perform public.loadq__far_check(p_driver, p_lat, p_lng);
end $$;
revoke all on function public.loadq__lot_visit_track_and_far(uuid, double precision, double precision) from public, anon, authenticated;

create or replace function public.update_my_location(p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or p_lat is null or p_lng is null then return; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  update public.drivers set current_lat = p_lat, current_lng = p_lng, location_at = now() where id = auth.uid();
  if found then perform public.loadq__lot_visit_track_and_far(auth.uid(), p_lat, p_lng); end if;
end $$;

create or replace function public.loadq_report_location(p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.drivers set current_lat = p_lat, current_lng = p_lng, location_at = now() where id = auth.uid();
  if found then perform public.loadq__lot_visit_track_and_far(auth.uid(), p_lat, p_lng); end if;
end $$;
