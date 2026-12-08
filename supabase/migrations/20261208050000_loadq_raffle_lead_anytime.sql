-- The principal admin may register drivers and give raffle numbers outside the scheduled times
-- (Thomas, 2026-12-08: "principal admin needs to be able to register and allow raffle beyond scheduled times").
-- Tablet « Tirage » panel, principal admin only (loadq_sheet_is_lead). Every action is audited.
--   * During registration / the draw: the normal rules (loadq_raffle_tablet_act), unchanged.
--   * Before registration opens, or between registration and the draw: « Inscrire » registers the driver
--     early (the day's round is created if needed). His number comes at the draw, with the code, as usual.
--   * After the draw has closed: « Inscrire » or « Donner un numéro » gives the next number after the last
--     one and puts him at the END of the line (positions move all day after 07:00). No code: this is the
--     principal admin's override.

-- Today's round, created if it does not exist yet (same values ensure_round would use), at any hour.
create or replace function public.loadq__raffle_round_any(p_zone text)
returns uuid language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare c public.loadq_raffle_config; svc date; rid uuid; s text; code text; draws timestamptz;
begin
  select * into c from public.loadq_raffle_config where zone_id = p_zone and enabled;
  if not found then return null; end if;
  svc := (now() at time zone c.timezone)::date;
  select id into rid from public.loadq_raffle_round where zone_id = p_zone and service_date = svc;
  if rid is not null then return rid; end if;
  s := encode(extensions.gen_random_bytes(32), 'hex');
  code := case when c.require_code then lpad((floor(random() * power(10, c.code_len)))::bigint::text, c.code_len, '0') end;
  draws := (svc + c.draw_at_local) at time zone c.timezone;
  insert into public.loadq_raffle_round(zone_id, service_date, destination_region, status,
        checkin_opens_at, checkin_closes_at, draw_opens_at, draw_at, admin_checkin_until, seed_commit, seed_reveal, code)
  values (p_zone, svc, c.destination_region, 'open',
          (svc + c.checkin_opens_local) at time zone c.timezone, (svc + c.checkin_closes_local) at time zone c.timezone,
          (svc + c.draw_opens_local) at time zone c.timezone, draws,
          case when c.admin_checkin_until_local is null then null else (svc + c.admin_checkin_until_local) at time zone c.timezone end,
          encode(extensions.digest(s, 'sha256'), 'hex'), s, code)
  on conflict (zone_id, service_date) do nothing returning id into rid;
  if rid is null then select id into rid from public.loadq_raffle_round where zone_id = p_zone and service_date = svc; end if;
  return rid;
end $$;
revoke all on function public.loadq__raffle_round_any(text) from public, anon, authenticated;

create or replace function public.loadq_raffle_lead_act(p_zone text, p_driver uuid, p_action text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare me uuid := auth.uid(); c public.loadq_raffle_config; r public.loadq_raffle_round; rid uuid; ph text;
        veh uuid; e public.loadq_raffle_entry; n int; pos int; res jsonb;
begin
  if p_action not in ('checkin','draw') then return jsonb_build_object('ok', false, 'error', 'bad_action'); end if;
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  select * into c from public.loadq_raffle_config where zone_id = p_zone and enabled;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  if not exists (select 1 from public.drivers where id = p_driver) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select v.id into veh from public.vehicles v where v.driver_id = p_driver and v.is_active order by v.id limit 1;
  if veh is null then return jsonb_build_object('ok', false, 'error', 'no_vehicle'); end if;

  rid := public.loadq__raffle_round_any(p_zone);
  if rid is null then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  perform public.loadq_raffle_tick(rid);
  ph := public.loadq_raffle_phase(rid);

  -- Inside the normal windows: the normal rules.
  if ph in ('checkin', 'draw') then
    return public.loadq_raffle_tablet_act(p_driver, p_action, p_zone);
  end if;

  -- Draw time is over but the round is not finalized yet: finalize first.
  select * into r from public.loadq_raffle_round where id = rid;
  if r.status = 'open' and now() >= r.draw_at then perform public.loadq_raffle_finalize(rid); end if;
  select * into r from public.loadq_raffle_round where id = rid for update;
  select * into e from public.loadq_raffle_entry where round_id = rid and driver_id = p_driver;

  -- Early: register now; the number comes at the draw.
  if r.status = 'open' then
    if p_action = 'draw' then return jsonb_build_object('ok', false, 'error', 'draw_not_open'); end if;
    if e.id is not null then return jsonb_build_object('ok', false, 'error', 'already_checked_in'); end if;
    insert into public.loadq_raffle_entry(round_id, driver_id, vehicle_id, raffle_key, device_id, geo_ok, code_ok, status)
    values (rid, p_driver, veh, encode(extensions.digest(r.seed_reveal || p_driver::text, 'sha256'), 'hex'), 'lead-' || p_driver::text,
            true, false, 'checked_in');
    insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
    values (rid, me, 'lead_checkin_early', jsonb_build_object('driver', p_driver));
    return jsonb_build_object('ok', true, 'registered', true, 'early', true);
  end if;

  -- After the draw: next number after the last one, end of the line.
  if e.assigned_number is not null and e.status = 'drawn' then
    return jsonb_build_object('ok', false, 'error', 'already_raffled', 'assigned_number', e.assigned_number); end if;
  select greatest(coalesce(max(assigned_number), 0), coalesce(r.hat_size, 0)) + 1 into n
    from public.loadq_raffle_entry where round_id = rid;
  if e.id is null then
    insert into public.loadq_raffle_entry(round_id, driver_id, vehicle_id, raffle_key, device_id, geo_ok, code_ok, status, assigned_number, drawn_at)
    values (rid, p_driver, veh, encode(extensions.digest(r.seed_reveal || p_driver::text, 'sha256'), 'hex'), 'lead-' || p_driver::text,
            true, true, 'drawn', n, now());
  else
    update public.loadq_raffle_entry set assigned_number = n, drawn_at = now(), code_ok = true, status = 'drawn' where id = e.id;
  end if;
  update public.loadq_raffle_round set entrant_count = (select count(*) from public.loadq_raffle_entry where round_id = rid and assigned_number is not null) where id = rid;

  pos := null;
  if not c.test_mode and not exists (select 1 from public.queue_entries q where q.driver_id = p_driver and q.status <> 'ended'
                                       and q.zone_id = r.zone_id and q.destination_region is not distinct from r.destination_region) then
    perform set_config('loadq.raffle_insert', '1', true);
    delete from public.queue_entries where driver_id = p_driver and status <> 'ended';
    select coalesce(max(position), 0) + 1 into pos from public.queue_entries
     where zone_id = r.zone_id and destination_region is not distinct from r.destination_region and status <> 'ended';
    insert into public.queue_entries(zone_id, driver_id, vehicle_id, position, status,
          destination_region, seats_boarded, seats_locked, seat_states, joined_at)
    values (r.zone_id, p_driver, veh, pos, 'waiting', r.destination_region, 0, 0, '[]'::jsonb, now());
    perform public.loadq_sync_loader(r.zone_id, r.destination_region);
  end if;
  insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
  values (rid, me, 'lead_late_number', jsonb_build_object('driver', p_driver, 'number', n, 'position', pos));
  return jsonb_build_object('ok', true, 'late', true, 'assigned_number', n, 'position', pos);
end $$;
revoke all on function public.loadq_raffle_lead_act(text, uuid, text) from public, anon;
grant execute on function public.loadq_raffle_lead_act(text, uuid, text) to authenticated;

-- The panel needs to know whether the viewer is the principal admin.
CREATE OR REPLACE FUNCTION public.loadq_raffle_tablet_list(p_zone text DEFAULT 'ottawa-universal-grocery'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.loadq_raffle_config; r public.loadq_raffle_round; v_phase text; svc date;
begin
  if not public.loadq_raffle_is_admin(p_zone) then return json_build_object('ok', false, 'error', 'not_raffle_admin'); end if;
  select * into c from public.loadq_raffle_config where zone_id = p_zone;
  if c.zone_id is null or not c.enabled then return json_build_object('ok', true, 'phase', 'none', 'entries', '[]'::json); end if;
  svc := (now() at time zone c.timezone)::date;
  select * into r from public.loadq_raffle_round where zone_id = p_zone and service_date = svc;
  v_phase := case
    when r.id is null then 'before'
    when now() < r.checkin_opens_at then 'before'
    when now() < coalesce(r.draw_opens_at, r.checkin_closes_at) then 'checkin'
    when now() < r.draw_at then 'draw'
    else 'closed' end;
  return json_build_object('ok', true, 'phase', v_phase, 'zone', p_zone, 'is_lead', public.loadq_sheet_is_lead(),
    'times', json_build_object('opens', to_char(coalesce(r.checkin_opens_at, (svc + c.checkin_opens_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'closes', to_char(coalesce(r.checkin_closes_at, (svc + c.checkin_closes_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'draw_opens', to_char(coalesce(r.draw_opens_at, (svc + c.draw_opens_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'draw_at', to_char(coalesce(r.draw_at, (svc + c.draw_at_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI')),
    'entries', coalesce((select json_agg(json_build_object('driver_id', e.driver_id, 'name', d.full_name,
        'checked_in_at', e.checked_in_at, 'number', e.assigned_number, 'drawn_at', e.drawn_at, 'status', e.status)
        order by e.assigned_number nulls last, e.checked_in_at)
      from public.loadq_raffle_entry e join public.drivers d on d.id = e.driver_id where e.round_id = r.id), '[]'::json));
end $function$;
