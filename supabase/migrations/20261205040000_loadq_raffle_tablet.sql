-- Raffle backup on the tablet (Thomas, 2026-12-05: "I wanted to add it on the tablet as another option"
-- → "Register + draw", "Raffle admins only").
-- A raffle admin at the lot can, for a driver standing in front of them whose app fails:
--   * register them during registration (05:00–06:09);
--   * draw their number during the draw (06:10–06:55) — the server draws from the hat as usual.
-- It runs the SAME function as the app (loadq__raffle_enter_core) on the driver's behalf, so every rule
-- holds (one number per driver, the hat, the times). The admin is at the lot, so the lot's own position
-- is used, and the code is the round's own code. Every action is audited (who did it, for whom).

create or replace function public.loadq_raffle_tablet_list(p_zone text default 'ottawa-universal-grocery')
returns json language plpgsql stable security definer set search_path to 'public' as $$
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
  return json_build_object('ok', true, 'phase', v_phase, 'zone', p_zone,
    'times', json_build_object('opens', to_char(coalesce(r.checkin_opens_at, (svc + c.checkin_opens_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'closes', to_char(coalesce(r.checkin_closes_at, (svc + c.checkin_closes_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'draw_opens', to_char(coalesce(r.draw_opens_at, (svc + c.draw_opens_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI'),
                               'draw_at', to_char(coalesce(r.draw_at, (svc + c.draw_at_local) at time zone c.timezone) at time zone c.timezone, 'HH24:MI')),
    'entries', coalesce((select json_agg(json_build_object('driver_id', e.driver_id, 'name', d.full_name,
        'checked_in_at', e.checked_in_at, 'number', e.assigned_number, 'drawn_at', e.drawn_at, 'status', e.status)
        order by e.assigned_number nulls last, e.checked_in_at)
      from public.loadq_raffle_entry e join public.drivers d on d.id = e.driver_id where e.round_id = r.id), '[]'::json));
end $$;
revoke all on function public.loadq_raffle_tablet_list(text) from public, anon;
grant execute on function public.loadq_raffle_tablet_list(text) to authenticated;

create or replace function public.loadq_raffle_tablet_act(p_driver uuid, p_action text, p_zone text default 'ottawa-universal-grocery')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); c public.loadq_raffle_config; r public.loadq_raffle_round; old_claims text; old_sub text; res jsonb; svc date;
begin
  if p_action not in ('checkin','draw') then return jsonb_build_object('ok', false, 'error', 'bad_action'); end if;
  if not public.loadq_raffle_is_admin(p_zone) then return jsonb_build_object('ok', false, 'error', 'not_raffle_admin'); end if;
  if not exists (select 1 from public.drivers where id = p_driver) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into c from public.loadq_raffle_config where zone_id = p_zone;
  svc := (now() at time zone c.timezone)::date;
  select * into r from public.loadq_raffle_round where zone_id = p_zone and service_date = svc;

  -- act as the driver for the one call, then switch back
  old_claims := current_setting('request.jwt.claims', true);
  old_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_driver, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_driver::text, true);
  if auth.uid() is distinct from p_driver then
    perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);
    return jsonb_build_object('ok', false, 'error', 'act_as_failed');
  end if;
  res := public.loadq__raffle_enter_core(p_zone, c.geofence_lat, c.geofence_lng, 5,
           case when p_action = 'draw' then coalesce(r.code, '') else '' end, 'tablet-' || p_driver::text);
  perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);

  insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
  values (r.id, me, 'tablet_' || p_action, jsonb_build_object('driver', p_driver, 'result', res));
  begin
    insert into public.loadq_raffle_attempts (zone_id, driver_id, ok, error, distance_m, accuracy_m, source, has_code)
    values (p_zone, p_driver, res->>'error' is null, res->>'error', 0, 5, 'tablet', p_action = 'draw');
  exception when others then null;
  end;
  return res;
end $$;
revoke all on function public.loadq_raffle_tablet_act(uuid, text, text) from public, anon;
grant execute on function public.loadq_raffle_tablet_act(uuid, text, text) to authenticated;
