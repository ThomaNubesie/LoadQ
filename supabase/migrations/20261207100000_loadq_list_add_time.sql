-- Add loading time from the tablet.
--
-- Until now this was a hand-written UPDATE against queue_entries (Fabio
-- 2026-11-28, Sylvio 2026-12-07), which meant it could only be done by someone
-- with database access and left no trace on the sheet. Everything that reads the
-- clock — the driver's app timer, the close watchdog, the sheet itself — reads
-- load_deadline, so moving it here moves it everywhere.
--
-- Gated on loadq_can_write_list like every other loadq_list_* write, and logged
-- through loadq_log so the change shows in the writer's activity.
create or replace function public.loadq_list_add_time(p_entry uuid, p_minutes int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_name text;
        v_status text; v_old timestamptz; v_new timestamptz;
begin
  if p_minutes is null or p_minutes = 0 then
    return jsonb_build_object('ok',false,'error','no_minutes'); end if;
  -- Bounded both ways: a slip of the finger should not park a car on the front
  -- of the line all day, and negative values are how time is taken back.
  if abs(p_minutes) > 240 then
    return jsonb_build_object('ok',false,'error','too_many_minutes','max',240); end if;

  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, d.full_name,
         qe.status, qe.load_deadline
    into v_zone, v_dest, v_pos, v_driver, v_name, v_status, v_old
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  -- Only a car actually on the clock has a deadline to move.
  if v_status <> 'loading' or v_old is null then
    return jsonb_build_object('ok',false,'error','not_loading','status',v_status); end if;

  v_new := v_old + make_interval(mins => p_minutes);
  -- Never shorten past now: taking time back ends the slot, it does not
  -- retroactively expire it. The writer departs the car instead.
  if v_new <= now() then
    return jsonb_build_object('ok',false,'error','would_expire',
      'minutes_available', greatest(0, floor(extract(epoch from (v_old - now()))/60)::int)); end if;

  update public.queue_entries
     set load_deadline         = v_new,
         load_minutes_override = greatest(1, coalesce(load_minutes_override, 180) + p_minutes),
         -- the deadline moved, so the staged "time is nearly up" nudges recompute
         expiry_stage = 0, expiry_msg_at = null
   where id = p_entry;

  perform public.loadq_log(v_zone, v_dest, 'add_time', v_driver, null, v_pos, null,
                           p_minutes, false,
                           case when p_minutes > 0 then '+' else '' end || p_minutes || ' min');

  return jsonb_build_object('ok',true,'driver',v_name,'minutes',p_minutes,
    'deadline', v_new,
    'minutes_left', floor(extract(epoch from (v_new - now()))/60)::int);
end $$;

revoke all on function public.loadq_list_add_time(uuid,int) from public;
grant execute on function public.loadq_list_add_time(uuid,int) to authenticated;
