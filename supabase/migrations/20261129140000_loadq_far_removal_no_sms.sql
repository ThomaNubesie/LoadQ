-- 100 km rule: no text (Thomas, 2026-11-29 22:50). App notification only; texts only if
-- loadq_settings far_removal_sms is set to 'true'.
insert into public.loadq_settings (key, value) select 'far_removal_sms', 'false'
where not exists (select 1 from public.loadq_settings where key = 'far_removal_sms');

CREATE OR REPLACE FUNCTION public.loadq__far_check(p_driver uuid, p_lat double precision, p_lng double precision)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- text only if loadq_settings far_removal_sms = 'true' (Thomas 2026-11-29 22:50: "no text" — push only)
    if lower(coalesce(public.loadq_setting('far_removal_sms'), 'false')) = 'true'
       and length(right(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), 10)) = 10 then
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
end $function$;
