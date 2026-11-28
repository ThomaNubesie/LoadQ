-- UG → Montréal daily rules (Thomas, 2026-11-28):
--   * 14:00 update. Everyone who was on the line before 14:00 and is not present at the update
--     is removed; the order is rebuilt keeping the original order minus the absent; drivers
--     added after 14:00 stay behind. Presence = the app's GPS at the lot (within the lot radius,
--     fix under 15 min old), corrected by the writer on the tablet. From 13:45 the tablet shows
--     the roll call; a writer confirms from 14:00; if nobody has by 14:15 it runs on its own.
--   * Ottawa label. Automatic: loaded at UG in the last 30 days and never at a Montréal lot in
--     that time. A writer's choice on the driver's profile (Oui / Non) always wins.
--   * 19:00. Ottawa-labelled drivers go to the back of the line, in their own order — except one
--     who is loading at 19:00.
-- Loading drivers are never removed or moved. Paused drivers (paused by a writer) are excused.

create table if not exists public.loadq_daily_rules (
  zone_id          text not null,
  destination      text not null,
  rollcall_open    time not null default '13:45',
  rollcall_at      time not null default '14:00',
  rollcall_auto_at time not null default '14:15',
  ottawa_back_at   time not null default '19:00',
  auto_from        date,                -- the 14:15 automatic run starts on this date (writer-confirmed only before)
  enabled          boolean not null default true,
  primary key (zone_id, destination)
);
alter table public.loadq_daily_rules enable row level security;
-- Thomas 2026-11-28: writer-confirmed only on Sun Nov 29; automatic fallback from Mon Nov 30.
insert into public.loadq_daily_rules (zone_id, destination, auto_from) values ('ottawa-universal-grocery', 'montreal', '2026-11-30')
on conflict do nothing;

create table if not exists public.loadq_driver_home (
  driver_id uuid primary key references public.drivers(id) on delete cascade,
  ottawa    boolean not null,
  set_by    uuid references public.drivers(id) on delete set null,
  set_at    timestamptz not null default now()
);
alter table public.loadq_driver_home enable row level security;

create table if not exists public.loadq_rollcall_mark (
  service_date date not null,
  entry_id     uuid not null,
  present      boolean not null,
  set_by       uuid references public.drivers(id) on delete set null,
  set_at       timestamptz not null default now(),
  primary key (service_date, entry_id)
);
alter table public.loadq_rollcall_mark enable row level security;

create table if not exists public.loadq_daily_run (
  service_date date not null,
  zone_id      text not null,
  destination  text not null,
  kind         text not null check (kind in ('rollcall', 'ottawa_back')),
  run_at       timestamptz not null default now(),
  run_by       uuid references public.drivers(id) on delete set null,
  auto         boolean not null default false,
  summary      jsonb,
  primary key (service_date, zone_id, destination, kind)
);
alter table public.loadq_daily_run enable row level security;

-- ── GPS fix (found while building presence) ─────────────────────────────────────────────────
-- The driver app's background location task and its 60-second foreground loop both call
-- update_my_location — which does not exist in this database (the 2026-05 v14 migration that
-- defined it targeted a drivers.last_seen_at column that was never created). Every one of those
-- calls has failed silently, so drivers.location_at only moved when loadq_report_location ran.
-- Recreate it on the columns that do exist. Passengers have no location columns: drivers only.
create or replace function public.update_my_location(p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or p_lat is null or p_lng is null then return; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  update public.drivers set current_lat = p_lat, current_lng = p_lng, location_at = now() where id = auth.uid();
end $$;
revoke all on function public.update_my_location(double precision, double precision) from public, anon;
grant execute on function public.update_my_location(double precision, double precision) to authenticated;

-- ── Ottawa label ────────────────────────────────────────────────────────────────────────────
create or replace function public.loadq_is_ottawa_auto(p_driver uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.loading_history h where h.driver_id = p_driver
                   and h.zone_id = 'ottawa-universal-grocery' and h.load_start_at > now() - interval '30 days')
     and not exists (select 1 from public.loading_history h where h.driver_id = p_driver
                   and h.zone_id like 'montreal-%' and h.load_start_at > now() - interval '30 days');
$$;

create or replace function public.loadq_is_ottawa(p_driver uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select ottawa from public.loadq_driver_home where driver_id = p_driver),
                  public.loadq_is_ottawa_auto(p_driver));
$$;

-- For the sheet: {driver_id: {ottawa, manual, auto}} for the drivers on screen.
create or replace function public.loadq_ottawa_flags(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.loadq_can_write_list(null) then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(i::text, jsonb_build_object(
      'ottawa', public.loadq_is_ottawa(i),
      'manual', (select ottawa from public.loadq_driver_home where driver_id = i),
      'auto', public.loadq_is_ottawa_auto(i)))
    from unnest(p_ids) i), '{}'::jsonb);
end $$;

-- p_value: true = Ottawa, false = not Ottawa, null = back to automatic.
create or replace function public.loadq_set_ottawa(p_driver uuid, p_value boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if p_value is null then
    delete from public.loadq_driver_home where driver_id = p_driver;
  else
    insert into public.loadq_driver_home (driver_id, ottawa, set_by) values (p_driver, p_value, auth.uid())
    on conflict (driver_id) do update set ottawa = excluded.ottawa, set_by = excluded.set_by, set_at = now();
  end if;
  perform public.loadq_log(null, null, 'ottawa_label', p_driver, null, null, null, null, false,
    case when p_value is null then 'auto' when p_value then 'oui' else 'non' end);
  return jsonb_build_object('ok', true, 'ottawa', public.loadq_is_ottawa(p_driver), 'manual', p_value,
                            'auto', public.loadq_is_ottawa_auto(p_driver));
end $$;

-- ── presence ────────────────────────────────────────────────────────────────────────────────
create or replace function public.loadq_driver_at_lot(p_driver uuid, p_zone text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select d.location_at > now() - interval '15 minutes'
       and 2 * 6371000 * asin(sqrt(
             power(sin(radians(d.current_lat - z.latitude) / 2), 2) +
             cos(radians(z.latitude)) * cos(radians(d.current_lat)) *
             power(sin(radians(d.current_lng - z.longitude) / 2), 2))) <= coalesce(z.radius_meters, 300)
      from public.drivers d, public.zones z where d.id = p_driver and z.id = p_zone
       and d.current_lat is not null and d.current_lng is not null), false);
$$;

-- Line order helper: renumber the active entries of a line 1..N in the given order.
-- Two passes because (zone, dest, position) is unique among active rows.
create or replace function public.loadq__renumber(p_zone text, p_dest text, p_order uuid[])
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.queue_entries set position = position + 100000
   where zone_id = p_zone and coalesce(destination_region, '') = coalesce(p_dest, '')
     and status in ('waiting', 'loading', 'standby', 'paused');
  update public.queue_entries qe set position = o.n
    from unnest(p_order) with ordinality as o(id, n) where qe.id = o.id;
  -- anything not in p_order (should not happen) goes after, in its old order
  update public.queue_entries qe set position = x.n
    from (select id, array_length(p_order, 1) + row_number() over (order by position) n
            from public.queue_entries
           where zone_id = p_zone and coalesce(destination_region, '') = coalesce(p_dest, '')
             and status in ('waiting', 'loading', 'standby', 'paused') and position > 100000) x
   where qe.id = x.id;
end $$;
revoke all on function public.loadq__renumber(text, text, uuid[]) from public, anon, authenticated;

-- ── 14:00 roll call ─────────────────────────────────────────────────────────────────────────
create or replace function public.loadq_rollcall_state(p_zone text, p_dest text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r public.loadq_daily_rules; tz text; now_l timestamp; today date; cutoff timestamptz; done jsonb;
begin
  select * into r from public.loadq_daily_rules where zone_id = p_zone and destination = p_dest and enabled;
  if r.zone_id is null then return jsonb_build_object('ok', true, 'applies', false); end if;
  if not public.loadq_can_write_list(p_zone) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  tz := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
  now_l := now() at time zone tz; today := now_l::date;
  cutoff := (today + r.rollcall_at) at time zone tz;
  select jsonb_build_object('run_at', run_at, 'auto', auto, 'summary', summary, 'by', (select full_name from public.drivers where id = run_by))
    into done from public.loadq_daily_run where service_date = today and zone_id = p_zone and destination = p_dest and kind = 'rollcall';
  return jsonb_build_object('ok', true, 'applies', true,
    'open', now_l::time >= r.rollcall_open and done is null,
    'can_run', now_l::time >= r.rollcall_at and done is null,
    'opens_at', r.rollcall_open, 'runs_at', r.rollcall_at, 'auto_at', r.rollcall_auto_at, 'done', done,
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'entry_id', qe.id, 'position', qe.position, 'driver_id', qe.driver_id, 'name', d.full_name, 'status', qe.status,
        'subject', qe.joined_at < cutoff and qe.status in ('waiting', 'standby'),
        'gps', public.loadq_driver_at_lot(qe.driver_id, p_zone),
        'gps_age_min', case when d.location_at is null then null else floor(extract(epoch from now() - d.location_at) / 60) end,
        'manual', m.present,
        'present', case when qe.status in ('loading', 'paused') then true
                        else coalesce(m.present, public.loadq_driver_at_lot(qe.driver_id, p_zone)) end)
        order by qe.position)
      from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
      left join public.loadq_rollcall_mark m on m.service_date = today and m.entry_id = qe.id
     where qe.zone_id = p_zone and coalesce(qe.destination_region, '') = p_dest
       and qe.status in ('waiting', 'loading', 'standby', 'paused')), '[]'::jsonb));
end $$;

create or replace function public.loadq_rollcall_mark_set(p_entry uuid, p_present boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_zone text; tz text;
begin
  select zone_id into v_zone from public.queue_entries where id = p_entry;
  if v_zone is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  tz := coalesce((select timezone from public.zones where id = v_zone), 'America/Toronto');
  if p_present is null then
    delete from public.loadq_rollcall_mark where service_date = (now() at time zone tz)::date and entry_id = p_entry;
  else
    insert into public.loadq_rollcall_mark (service_date, entry_id, present, set_by)
    values ((now() at time zone tz)::date, p_entry, p_present, auth.uid())
    on conflict (service_date, entry_id) do update set present = excluded.present, set_by = excluded.set_by, set_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- The update itself. p_actor null = automatic (14:15 fallback).
create or replace function public.loadq__rollcall_exec(p_zone text, p_dest text, p_auto boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.loadq_daily_rules; tz text; now_l timestamp; today date; cutoff timestamptz;
        e record; removed jsonb := '[]'::jsonb; ord uuid[]; kept int;
begin
  select * into r from public.loadq_daily_rules where zone_id = p_zone and destination = p_dest and enabled;
  if r.zone_id is null then return jsonb_build_object('ok', false, 'error', 'not_configured'); end if;
  tz := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
  now_l := now() at time zone tz; today := now_l::date; cutoff := (today + r.rollcall_at) at time zone tz;
  if now_l::time < r.rollcall_at then return jsonb_build_object('ok', false, 'error', 'too_early', 'runs_at', r.rollcall_at); end if;
  if exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = p_zone and destination = p_dest and kind = 'rollcall') then
    return jsonb_build_object('ok', false, 'error', 'already_done'); end if;

  for e in
    select qe.id, qe.position, qe.driver_id, d.full_name,
           coalesce(m.present, public.loadq_driver_at_lot(qe.driver_id, p_zone)) as present
      from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
      left join public.loadq_rollcall_mark m on m.service_date = today and m.entry_id = qe.id
     where qe.zone_id = p_zone and coalesce(qe.destination_region, '') = p_dest
       and qe.status in ('waiting', 'standby') and qe.joined_at < cutoff and coalesce(qe.seats_boarded, 0) = 0
     order by qe.position
  loop
    if not e.present then
      update public.queue_entries set status = 'ended', end_reason = 'absent_1400', load_start_at = null, load_deadline = null
       where id = e.id;
      perform public.loadq_log(p_zone, p_dest, 'absent_1400', e.driver_id, null, e.position, null, null, false,
        case when p_auto then 'mise à jour automatique 14 h 15' else 'mise à jour de 14 h' end);
      removed := removed || jsonb_build_object('name', e.full_name, 'position', e.position);
    end if;
  end loop;

  select array_agg(id order by position) into ord from public.queue_entries
   where zone_id = p_zone and coalesce(destination_region, '') = p_dest and status in ('waiting', 'loading', 'standby', 'paused');
  if ord is not null then perform public.loadq__renumber(p_zone, p_dest, ord); end if;
  kept := coalesce(array_length(ord, 1), 0);

  insert into public.loadq_daily_run (service_date, zone_id, destination, kind, run_by, auto, summary)
  values (today, p_zone, p_dest, 'rollcall', auth.uid(), p_auto,
          jsonb_build_object('removed', removed, 'kept', kept));
  perform public.loadq_log(p_zone, p_dest, 'rollcall', null, null, null, null, kept, false,
    jsonb_array_length(removed)::text || ' retiré(s)');
  return jsonb_build_object('ok', true, 'removed', removed, 'kept', kept);
end $$;
revoke all on function public.loadq__rollcall_exec(text, text, boolean) from public, anon, authenticated;

create or replace function public.loadq_rollcall_run(p_zone text, p_dest text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.loadq_can_write_list(p_zone) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  return public.loadq__rollcall_exec(p_zone, p_dest, false);
end $$;

-- ── 19:00 Ottawa to the back ────────────────────────────────────────────────────────────────
create or replace function public.loadq__ottawa_back_exec(p_zone text, p_dest text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare tz text; today date; front uuid[]; back uuid[]; moved jsonb := '[]'::jsonb; e record; newpos int;
begin
  tz := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
  today := (now() at time zone tz)::date;
  if exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = p_zone and destination = p_dest and kind = 'ottawa_back') then
    return jsonb_build_object('ok', false, 'error', 'already_done'); end if;

  select array_agg(id order by position) filter (where not (status <> 'loading' and public.loadq_is_ottawa(driver_id))),
         array_agg(id order by position) filter (where status <> 'loading' and public.loadq_is_ottawa(driver_id))
    into front, back
    from public.queue_entries
   where zone_id = p_zone and coalesce(destination_region, '') = p_dest and status in ('waiting', 'loading', 'standby', 'paused');

  if back is not null then
    for e in select qe.id, qe.position, qe.driver_id from public.queue_entries qe where qe.id = any(back) order by qe.position loop
      newpos := coalesce(array_length(front, 1), 0) + array_position(back, e.id);
      if newpos <> e.position then
        perform public.loadq_log(p_zone, p_dest, 'ottawa_back', e.driver_id, null, e.position, newpos, null, false, '19 h');
        moved := moved || jsonb_build_object('driver_id', e.driver_id, 'from', e.position, 'to', newpos);
      end if;
    end loop;
    perform public.loadq__renumber(p_zone, p_dest, coalesce(front, '{}') || back);
  end if;

  insert into public.loadq_daily_run (service_date, zone_id, destination, kind, auto, summary)
  values (today, p_zone, p_dest, 'ottawa_back', true, jsonb_build_object('moved', moved));
  return jsonb_build_object('ok', true, 'moved', moved);
end $$;
revoke all on function public.loadq__ottawa_back_exec(text, text) from public, anon, authenticated;

-- ── the clock ───────────────────────────────────────────────────────────────────────────────
-- Called every 5 minutes by pg_cron (GMT-proof: the local time is checked here).
create or replace function public.loadq_daily_rules_tick()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.loadq_daily_rules; tz text; now_l timestamp; today date; out jsonb := '[]'::jsonb;
begin
  for r in select * from public.loadq_daily_rules where enabled loop
    tz := coalesce((select timezone from public.zones where id = r.zone_id), 'America/Toronto');
    now_l := now() at time zone tz; today := now_l::date;
    -- 14:15 fallback: nobody confirmed the 14:00 update (only until 16:00, never the next morning)
    if now_l::time >= r.rollcall_auto_at and now_l::time < time '16:00' and (r.auto_from is null or today >= r.auto_from)
       and not exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = r.zone_id
                         and destination = r.destination and kind = 'rollcall') then
      out := out || jsonb_build_object('rollcall', public.loadq__rollcall_exec(r.zone_id, r.destination, true));
    end if;
    -- 19:00 Ottawa to the back (within the hour, once)
    if now_l::time >= r.ottawa_back_at and now_l::time < r.ottawa_back_at + interval '1 hour'
       and not exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = r.zone_id
                         and destination = r.destination and kind = 'ottawa_back') then
      out := out || jsonb_build_object('ottawa_back', public.loadq__ottawa_back_exec(r.zone_id, r.destination));
    end if;
  end loop;
  return out;
end $$;
revoke all on function public.loadq_daily_rules_tick() from public, anon, authenticated;

revoke all on function public.loadq_ottawa_flags(uuid[]) from public, anon;
revoke all on function public.loadq_set_ottawa(uuid, boolean) from public, anon;
revoke all on function public.loadq_rollcall_state(text, text) from public, anon;
revoke all on function public.loadq_rollcall_mark_set(uuid, boolean) from public, anon;
revoke all on function public.loadq_rollcall_run(text, text) from public, anon;
grant execute on function public.loadq_ottawa_flags(uuid[]) to authenticated;
grant execute on function public.loadq_set_ottawa(uuid, boolean) to authenticated;
grant execute on function public.loadq_rollcall_state(text, text) to authenticated;
grant execute on function public.loadq_rollcall_mark_set(uuid, boolean) to authenticated;
grant execute on function public.loadq_rollcall_run(text, text) to authenticated;

select cron.schedule('loadq-ug-daily-rules', '*/5 * * * *', $$select public.loadq_daily_rules_tick()$$);
