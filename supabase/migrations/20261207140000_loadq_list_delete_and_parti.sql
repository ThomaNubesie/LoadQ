-- Two ways off the list, with different consequences.
--
--   delete — the row was a mistake. It disappears, nothing is recorded against
--            the driver, and they may rejoin immediately.
--   parti  — the driver left the lot. The entry ends, and they cannot rejoin
--            THAT lot for 8 hours.
--
-- Until now the only removal was 'absent', which carries no consequence at all,
-- so a driver who drove off could re-join the back of the line a minute later.

create table if not exists public.loadq_lot_parti (
  id            uuid primary key default gen_random_uuid(),
  driver_id     uuid not null references public.drivers(id) on delete cascade,
  zone_id       text not null references public.zones(id) on delete cascade,
  entry_id      uuid,
  marked_at     timestamptz not null default now(),
  until         timestamptz not null,
  marked_by     uuid references public.drivers(id),
  note          text,
  cancelled_at  timestamptz,
  cancelled_by  uuid references public.drivers(id)
);
create index if not exists loadq_lot_parti_active
  on public.loadq_lot_parti (driver_id, zone_id, until) where cancelled_at is null;

alter table public.loadq_lot_parti enable row level security;
drop policy if exists loadq_lot_parti_read_own on public.loadq_lot_parti;
create policy loadq_lot_parti_read_own on public.loadq_lot_parti
  for select to authenticated using (driver_id = auth.uid() or public.loadq_is_admin());

-- Is this driver currently shut out of this lot? Returns the moment they may
-- return, or null when they are free to join.
create or replace function public.loadq_parti_until(p_driver uuid, p_zone text)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(p.until) from public.loadq_lot_parti p
   where p.driver_id = p_driver and p.zone_id = p_zone
     and p.cancelled_at is null and p.until > now();
$$;
grant execute on function public.loadq_parti_until(uuid,text) to authenticated;

-- Enforcement lives in the existing insert gate, so it holds for the app's
-- direct insert, the tablet, and anything else that ever writes the table. The
-- app's own 60-minute depart cooldown is client-side only; this one is not.
create or replace function public.queue_entries_require_eligible()
returns trigger language plpgsql security definer set search_path = public as $$
declare d public.drivers; v_due timestamptz; v_until timestamptz;
begin
  select * into d from public.drivers where id = new.driver_id;

  -- Absolute, and checked before any caller is trusted. No admin, no list writer, no cron.
  if d.blocked then raise exception 'account is blocked'; end if;

  -- Marked "parti" at this lot: the driver cannot put themselves back on that
  -- line until the 8 hours are up. Checked before the admin/writer exemptions
  -- below so it still binds a driver who is also an admin — but only on their
  -- OWN join, leaving a writer free to undo a mistaken mark deliberately.
  if auth.uid() is not null and auth.uid() = new.driver_id then
    v_until := public.loadq_parti_until(new.driver_id, new.zone_id);
    if v_until is not null then
      raise exception 'you were marked gone from this lot — you can rejoin at %',
        to_char(v_until at time zone 'America/Toronto', 'HH24:MI');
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
end $$;

-- ── parti: they left. Ends the entry and shuts the lot for 8 hours. ──
create or replace function public.loadq_list_parti(p_entry uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_name text;
        v_status text; v_boarded int; v_until timestamptz; v_next jsonb; v_id uuid;
begin
  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, d.full_name,
         qe.status, coalesce(qe.seats_boarded,0)
    into v_zone, v_dest, v_pos, v_driver, v_name, v_status, v_boarded
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if v_status = 'ended' then return jsonb_build_object('ok',false,'error','already_ended'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  -- Someone is in the car. If they drove off with passengers that is a
  -- departure, not a disappearance — depart them so the seats are recorded.
  if v_boarded > 0 then
    return jsonb_build_object('ok',false,'error','passengers_aboard','seats_boarded',v_boarded); end if;

  v_until := now() + interval '8 hours';
  update public.queue_entries
     set status = 'ended', end_reason = 'parti', load_start_at = null, load_deadline = null
   where id = p_entry;
  insert into public.loadq_lot_parti (driver_id, zone_id, entry_id, until, marked_by, note)
  values (v_driver, v_zone, p_entry, v_until, auth.uid(), p_note)
  returning id into v_id;

  perform public.loadq_log(v_zone, v_dest, 'parti', v_driver, null, v_pos, null, null, false,
                           coalesce(p_note,'') || ' (8 h)');
  if v_status = 'loading' then perform public.loadq_sync_loader(v_zone, v_dest, true); end if;

  select jsonb_build_object('position', qe.position, 'name', d.full_name) into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'was_position',v_pos,'parti_id',v_id,
    'until',v_until, 'was_loading', v_status = 'loading', 'now_loading', v_next);
end $$;

-- Undo a mark made in error: the block lifts at once.
create or replace function public.loadq_list_parti_cancel(p_driver uuid, p_zone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.loadq_can_write_list(p_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  update public.loadq_lot_parti
     set cancelled_at = now(), cancelled_by = auth.uid()
   where driver_id = p_driver and zone_id = p_zone and cancelled_at is null and until > now();
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok',false,'error','no_parti'); end if;
  perform public.loadq_log(p_zone, null, 'parti_cancel', p_driver, null, null, null, null, false, null);
  return jsonb_build_object('ok',true,'lifted',n);
end $$;

-- ── delete: the row should not exist. No record, no consequence. ──
create or replace function public.loadq_list_delete(p_entry uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_name text;
        v_status text; v_boarded int; v_locked int; v_next jsonb;
begin
  select qe.zone_id, qe.destination_region, qe.position, qe.driver_id, d.full_name,
         qe.status, coalesce(qe.seats_boarded,0), coalesce(qe.seats_locked,0)
    into v_zone, v_dest, v_pos, v_driver, v_name, v_status, v_boarded, v_locked
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  -- Refuse while anyone is counting on that car: a reserved or boarded seat is
  -- a passenger who would simply vanish from the board.
  if v_boarded > 0 or v_locked > 0 then
    return jsonb_build_object('ok',false,'error','seats_taken',
      'seats_boarded',v_boarded,'seats_locked',v_locked); end if;
  if exists (select 1 from public.seat_claims c where c.queue_entry_id = p_entry and c.status in ('pending','confirmed')) then
    return jsonb_build_object('ok',false,'error','seats_claimed'); end if;

  delete from public.queue_entries where id = p_entry;
  perform public.loadq_log(v_zone, v_dest, 'delete', v_driver, null, v_pos, null, null, false, null);
  if v_status = 'loading' then perform public.loadq_sync_loader(v_zone, v_dest, true); end if;

  select jsonb_build_object('position', qe.position, 'name', d.full_name) into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'was_position',v_pos,
    'was_loading', v_status = 'loading', 'now_loading', v_next);
end $$;

revoke all on function public.loadq_list_parti(uuid,text)        from public;
revoke all on function public.loadq_list_parti_cancel(uuid,text)  from public;
revoke all on function public.loadq_list_delete(uuid)             from public;
grant execute on function public.loadq_list_parti(uuid,text)       to authenticated;
grant execute on function public.loadq_list_parti_cancel(uuid,text) to authenticated;
grant execute on function public.loadq_list_delete(uuid)           to authenticated;
