-- « Parti » on the tablet (Thomas, 2026-12-08): "he left with passengers and could also be he left without
-- passengers. once marked partir he can only join till 8 hours after. but can be overwritten by principal admin."
--   * One « Parti » button. With passengers → loadq_list_depart (as before) + the 8-hour block.
--     Without → loadq_list_parti (MacBook, 20261207140000) — also 8 hours.
--   * The block now binds every way back onto that lot except the principal admin (loadq_sheet_is_lead).
--   * Lifting it: principal admin; or the writer who marked it, within 2 minutes (a mis-tap undo).

CREATE OR REPLACE FUNCTION public.queue_entries_require_eligible()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.drivers; v_due timestamptz; v_until timestamptz;
begin
  select * into d from public.drivers where id = new.driver_id;

  -- Absolute, and checked before any caller is trusted. No admin, no list writer, no cron.
  if d.blocked then raise exception 'account is blocked'; end if;

  -- 2026-12-08 (Thomas): once marked « parti » — with or without passengers — the driver may not rejoin
  -- that lot for 8 hours by ANY path: his own app, a writer on the tablet, the raffle. Only the principal
  -- admin can put him back. System/cron inserts (no auth.uid) are not people and pass.
  if auth.uid() is not null and not public.loadq_sheet_is_lead() then
    v_until := public.loadq_parti_until(new.driver_id, new.zone_id);
    if v_until is not null then
      raise exception 'Parti de ce lot : retour possible à % — seul l''administrateur principal peut le remettre avant. / Marked gone from this lot: you can rejoin at %.',
        to_char(v_until at time zone 'America/Toronto', 'HH24:MI'), to_char(v_until at time zone 'America/Toronto', 'HH24:MI');
    end if;
  end if;

  if auth.uid() is null then return new; end if;
  if exists (select 1 from public.drivers a where a.id = auth.uid() and a.is_admin) then return new; end if;
  if exists (select 1 from public.loadq_list_writer w where w.driver_id = auth.uid()) then return new; end if;

  if d.id is null then raise exception 'driver profile required to join the queue'; end if;
  if not coalesce(d.verified, false) then raise exception 'account must be verified to join the queue'; end if;

  if public.loadq_undertaking_required_for(new.driver_id)
     and not public.loadq_has_undertaking(new.driver_id) then
    raise exception 'you must accept the operating conditions before joining the queue';
  end if;

  if public.loadq_require_membership()
     and not public.loadq_membership_ok(new.driver_id) then
    v_due := public.loadq_membership_due_at(new.driver_id);
    raise exception 'membership contribution of $% was due on % — pay it to rejoin the queue',
      to_char(public.loadq_membership_fee_cents()/100.0, 'FM999D00'),
      to_char(v_due at time zone 'America/Toronto', 'FMDD Mon YYYY');
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_list_depart(p_entry uuid, p_seats integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_vehicle uuid;
        v_status text; v_name text; v_seats int; v_locked int; v_cap int; v_next jsonb;
        v_unmarked json;
begin
  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, qe.vehicle_id,
         qe.status, d.full_name, coalesce(p_seats, qe.seats_boarded, 0),
         coalesce(qe.seats_locked,0), greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)
    into v_zone, v_dest, v_pos, v_driver, v_vehicle, v_status, v_name, v_seats, v_locked, v_cap
  from public.queue_entries qe
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;

  -- 2026-12-06: an unpaid seat may leave once its payment method is chosen (the driver collects on
  -- the way). Only a seat with no method at all stops the car.
  v_unmarked := public.loadq_entry_unmarked_seats(p_entry);
  if json_array_length(v_unmarked) > 0 then
    return jsonb_build_object('ok', false, 'error', 'unmarked_seats',
      'seats', v_unmarked,
      'detail', 'Choisissez Interac ou Comptant pour ces places, ou libérez-les. / Pick Interac or Cash for these seats, or release them.');
  end if;

  if p_seats is not null and p_seats < v_locked then
    return jsonb_build_object('ok',false,'error','below_reserved','reserved',v_locked); end if;
  if p_seats is not null and v_cap > 0 and p_seats > v_cap then
    return jsonb_build_object('ok',false,'error','over_capacity','capacity',v_cap); end if;

  if p_seats is not null then
    perform public.loadq_list_seats(p_entry, p_seats);
  end if;

  perform public.loadq_admin_depart(p_entry, v_seats);
  perform public.loadq_sync_loader(v_zone, v_dest, true);
  perform public.loadq_close_departure(p_entry);
  -- 2026-12-08 (Thomas): « Parti » with passengers also shuts that lot to him for 8 hours.
  insert into public.loadq_lot_parti (driver_id, zone_id, entry_id, until, marked_by, note)
  values (v_driver, v_zone, p_entry, now() + interval '8 hours', auth.uid(), 'départ avec passagers');
  perform public.loadq_log(v_zone, v_dest, 'depart', v_driver, null, v_pos, null, v_seats, false, null);

  select jsonb_build_object('position', qe.position, 'name', d.full_name)
    into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'seats',v_seats,'reserved',v_locked,
    'owing', public.loadq_entry_unpaid_seats(p_entry),
    'now_loading',v_next,
    'receipt', public.loadq_departure_receipt(p_entry),
    'undo', jsonb_build_object('zone',v_zone,'dest',v_dest,'position',v_pos,
      'driver_id',v_driver,'vehicle_id',v_vehicle,'was_status',v_status,'seats',v_seats));
end $function$;

create or replace function public.loadq_list_parti_cancel(p_driver uuid, p_zone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.loadq_can_write_list(p_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  update public.loadq_lot_parti
     set cancelled_at = now(), cancelled_by = auth.uid()
   where driver_id = p_driver and zone_id = p_zone and cancelled_at is null and until > now()
     and (public.loadq_sheet_is_lead() or (marked_by = auth.uid() and marked_at > now() - interval '2 minutes'));
  get diagnostics n = row_count;
  if n = 0 then
    return jsonb_build_object('ok',false,'error',
      case when exists (select 1 from public.loadq_lot_parti where driver_id = p_driver and zone_id = p_zone
                          and cancelled_at is null and until > now()) then 'lead_only' else 'no_parti' end); end if;
  perform public.loadq_log(p_zone, null, 'parti_cancel', p_driver, null, null, null, null, false, null);
  return jsonb_build_object('ok',true,'lifted',n);
end $$;

-- The tablet's driver profile: is he shut out of a lot right now, and until when.
create or replace function public.loadq_driver_parti(p_driver uuid)
returns json language sql stable security definer set search_path = public as $$
  select case when not public.loadq_can_write_list(null) then '[]'::json else coalesce((
    select json_agg(json_build_object('zone_id', p.zone_id, 'zone', z.name, 'until', p.until, 'marked_at', p.marked_at,
             'by', (select full_name from drivers where id = p.marked_by), 'note', p.note) order by p.until desc)
      from loadq_lot_parti p left join zones z on z.id = p.zone_id
     where p.driver_id = p_driver and p.cancelled_at is null and p.until > now()), '[]'::json) end
$$;
revoke all on function public.loadq_driver_parti(uuid) from public, anon;
grant execute on function public.loadq_driver_parti(uuid) to authenticated;
