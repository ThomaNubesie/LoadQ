-- Ottawa drivers are REMOVED at 20:00 (Thomas, 2026-11-29: "they are all Ottawa drivers, they
-- were supposed to be removed at 8pm"). 19:00 still sends them to the back; at 20:00 every
-- Ottawa-labelled driver still on the line is taken off (not one who is loading or has passengers
-- or a paid seat). No message — like "Absent". Logged as 'ottawa_20h'.
alter table public.loadq_daily_rules add column if not exists ottawa_remove_at time not null default '20:00';
alter table public.loadq_daily_run drop constraint if exists loadq_daily_run_kind_check;
alter table public.loadq_daily_run add constraint loadq_daily_run_kind_check check (kind in ('rollcall', 'ottawa_back', 'ottawa_remove'));

create or replace function public.loadq__ottawa_remove_exec(p_zone text, p_dest text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare tz text; today date; e record; removed jsonb := '[]'::jsonb;
begin
  tz := coalesce((select timezone from public.zones where id = p_zone), 'America/Toronto');
  today := (now() at time zone tz)::date;
  if exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = p_zone and destination = p_dest and kind = 'ottawa_remove') then
    return jsonb_build_object('ok', false, 'error', 'already_done'); end if;
  for e in
    select qe.id, qe.position, qe.driver_id, d.full_name from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
     where qe.zone_id = p_zone and coalesce(qe.destination_region, '') = p_dest
       and qe.status in ('waiting', 'standby', 'paused') and public.loadq_is_ottawa(qe.driver_id)
       and coalesce(qe.seats_boarded, 0) = 0
       and not exists (select 1 from public.loadq_seats s where s.entry_id = qe.id and s.status = 'paid')
     order by qe.position
  loop
    update public.queue_entries set status = 'ended', end_reason = 'ottawa_20h', load_start_at = null, load_deadline = null where id = e.id;
    perform public.loadq_log(p_zone, p_dest, 'ottawa_20h', e.driver_id, null, e.position, null, null, false, 'Ottawa — 20 h');
    removed := removed || jsonb_build_object('name', e.full_name, 'position', e.position);
  end loop;
  insert into public.loadq_daily_run (service_date, zone_id, destination, kind, auto, summary)
  values (today, p_zone, p_dest, 'ottawa_remove', true, jsonb_build_object('removed', removed));
  return jsonb_build_object('ok', true, 'removed', removed);
end $$;
revoke all on function public.loadq__ottawa_remove_exec(text, text) from public, anon, authenticated;

create or replace function public.loadq_daily_rules_tick()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.loadq_daily_rules; tz text; now_l timestamp; today date; out jsonb := '[]'::jsonb;
begin
  for r in select * from public.loadq_daily_rules where enabled loop
    tz := coalesce((select timezone from public.zones where id = r.zone_id), 'America/Toronto');
    now_l := now() at time zone tz; today := now_l::date;
    if now_l::time >= r.rollcall_auto_at and now_l::time < time '16:00' and (r.auto_from is null or today >= r.auto_from)
       and not exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = r.zone_id
                         and destination = r.destination and kind = 'rollcall') then
      out := out || jsonb_build_object('rollcall', public.loadq__rollcall_exec(r.zone_id, r.destination, true));
    end if;
    if now_l::time >= r.ottawa_back_at and now_l::time < r.ottawa_back_at + interval '1 hour'
       and not exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = r.zone_id
                         and destination = r.destination and kind = 'ottawa_back') then
      out := out || jsonb_build_object('ottawa_back', public.loadq__ottawa_back_exec(r.zone_id, r.destination));
    end if;
    -- 20:00 (until midnight, once): Ottawa drivers off the line
    if now_l::time >= r.ottawa_remove_at
       and not exists (select 1 from public.loadq_daily_run where service_date = today and zone_id = r.zone_id
                         and destination = r.destination and kind = 'ottawa_remove') then
      out := out || jsonb_build_object('ottawa_remove', public.loadq__ottawa_remove_exec(r.zone_id, r.destination));
    end if;
  end loop;
  return out;
end $$;
revoke all on function public.loadq_daily_rules_tick() from public, anon, authenticated;
