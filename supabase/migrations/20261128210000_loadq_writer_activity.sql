-- Writer activity (2026-11-28): log the actions that were not logged, and read a writer's full history.
-- 0) profile edits and document photos are not tied to a lot, so the log's zone may be empty
alter table public.loadq_list_log alter column zone_id drop not null;

-- 1) the six functions now call loadq_log
CREATE OR REPLACE FUNCTION public.loadq_list_move(p_entry uuid, p_new_pos integer, p_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_is_admin boolean; v_chk jsonb; v_old int; v_driver text;
begin
  select qe.zone_id, qe.position, d.full_name into v_zone, v_old, v_driver
    from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
   where qe.id = p_entry;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;

  v_is_admin := coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false);
  if not v_is_admin then
    v_chk := public.loadq_verify_admin_code(p_code);
    if not coalesce((v_chk->>'ok')::boolean,false) then
      return jsonb_build_object('ok',false,'error',coalesce(v_chk->>'error','bad_code'),
                                'retry_after_minutes', v_chk->'retry_after_minutes');
    end if;
  end if;

  perform public.loadq_admin_move(p_entry, p_new_pos);
  perform public.loadq_log(v_zone, (select destination_region from public.queue_entries where id = p_entry), 'move',
    (select driver_id from public.queue_entries where id = p_entry), null, v_old, p_new_pos, null, not v_is_admin, null);
  return jsonb_build_object('ok',true,'driver',v_driver,'from',v_old,'to',p_new_pos,
                            'approved_by_code', not v_is_admin);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_list_depart(p_entry uuid, p_seats integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_dest text; v_pos int; v_driver uuid; v_vehicle uuid;
        v_status text; v_name text; v_seats int; v_locked int; v_cap int; v_next jsonb;
        v_unpaid json;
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

  -- Nobody leaves owing a fare. Collect it, or release the seat — both are one tap away.
  v_unpaid := public.loadq_entry_unpaid_seats(p_entry);
  if json_array_length(v_unpaid) > 0 then
    return jsonb_build_object('ok', false, 'error', 'unpaid_seats',
      'seats', v_unpaid,
      'detail', 'Encaissez ou libérez ces places avant le départ. / Collect or release these seats before departure.');
  end if;

  if p_seats is not null and p_seats < v_locked then
    return jsonb_build_object('ok',false,'error','below_reserved','reserved',v_locked); end if;
  if p_seats is not null and v_cap > 0 and p_seats > v_cap then
    return jsonb_build_object('ok',false,'error','over_capacity','capacity',v_cap); end if;

  if p_seats is not null then
    perform public.loadq_list_seats(p_entry, p_seats);
  end if;

  perform public.loadq_admin_depart(p_entry, v_seats);
  -- force: this is the human saying the car has gone, so the line may advance.
  perform public.loadq_sync_loader(v_zone, v_dest, true);
  -- the money is now frozen for this car: one payout, computed from paid seats only
  perform public.loadq_close_departure(p_entry);
  perform public.loadq_log(v_zone, v_dest, 'depart', v_driver, null, v_pos, null, v_seats, false, null);

  select jsonb_build_object('position', qe.position, 'name', d.full_name)
    into v_next
  from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
  where qe.zone_id = v_zone and coalesce(qe.destination_region,'') = coalesce(v_dest,'')
    and qe.status = 'loading' limit 1;

  return jsonb_build_object('ok',true,'driver',v_name,'seats',v_seats,'reserved',v_locked,
    'now_loading',v_next,
    'receipt', public.loadq_departure_receipt(p_entry),
    'undo', jsonb_build_object('zone',v_zone,'dest',v_dest,'position',v_pos,
      'driver_id',v_driver,'vehicle_id',v_vehicle,'was_status',v_status,'seats',v_seats));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_release(p_seat uuid, p_reason text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats;
begin
  select * into s from loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  -- A paid seat is money received; releasing it is a refund decision, not a tap on a tablet.
  if s.status = 'paid' then
    return json_build_object('ok', false, 'error', 'seat_is_paid',
      'detail', 'Refund it before releasing — the passenger has already paid LoadQ.'); end if;
  update loadq_seats set status='released', released_at=now(), updated_at=now() where id = p_seat;
  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_release', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, s.reference, p_reason))
     from public.queue_entries qe where qe.id = s.entry_id;
  return json_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_seat_mark_paid(p_seat uuid, p_method text DEFAULT 'interac'::text, p_reference text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,'')));
begin
  select * into s from loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_m not in ('card','interac') then
    return json_build_object('ok', false, 'error', 'bad_method',
      'detail', 'card or interac — the driver does not take cash'); end if;
  if s.status = 'paid' then
    return json_build_object('ok', true, 'already', true); end if;

  update loadq_seats
     set status = 'paid', method = v_m, paid_at = now(),
         reference = coalesce(nullif(btrim(coalesce(p_reference,'')),''), reference),
         updated_at = now()
   where id = p_seat;
  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_paid', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m, coalesce(nullif(btrim(coalesce(p_reference,'')),''), s.reference)))
     from public.queue_entries qe where qe.id = s.entry_id;
  return json_build_object('ok', true, 'seat_no', s.seat_no);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet_driver_update(p_driver uuid, p_vehicle uuid, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  lead boolean := public.loadq_sheet_is_lead();
  d public.drivers; vb jsonb := p_body -> 'vehicle';
  v_phone text; v_name text; v_email text; v_year int; v_seats int;
begin
  if not public.loadq_can_write_list(null) then
    return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if not lead and (p_body ? 'full_name' or p_body ? 'email' or p_body ? 'verified' or p_body ? 'blocked') then
    return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;

  if p_body ? 'phone' then
    v_phone := nullif(trim(p_body ->> 'phone'), '');
    if v_phone is not null and length(regexp_replace(v_phone, '\D', '', 'g')) < 10 then
      return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
    update public.drivers set phone = v_phone where id = p_driver;
  end if;

  if lead then
    if p_body ? 'full_name' then
      v_name := nullif(trim(p_body ->> 'full_name'), '');
      if v_name is null then return jsonb_build_object('ok', false, 'error', 'name_required'); end if;
      if v_name is distinct from d.full_name then
        update public.drivers set previous_name = d.full_name, full_name = v_name, name_corrected_at = now()
         where id = p_driver;
      end if;
    end if;
    if p_body ? 'email' then
      v_email := nullif(lower(trim(p_body ->> 'email')), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        return jsonb_build_object('ok', false, 'error', 'invalid_email'); end if;
      update public.drivers set email = v_email where id = p_driver;
    end if;
    if p_body ? 'verified' then
      update public.drivers set verified = (p_body ->> 'verified')::boolean where id = p_driver; end if;
    if p_body ? 'blocked' then
      update public.drivers set blocked = (p_body ->> 'blocked')::boolean,
             blocked_at = case when (p_body ->> 'blocked')::boolean then now() else null end
       where id = p_driver;
    end if;
  end if;

  if vb is not null and jsonb_typeof(vb) = 'object' then
    if p_vehicle is null or not exists (select 1 from public.vehicles where id = p_vehicle and driver_id = p_driver) then
      return jsonb_build_object('ok', false, 'error', 'vehicle_not_found'); end if;
    v_year  := nullif(vb ->> 'year', '')::int;
    v_seats := nullif(vb ->> 'seats', '')::int;
    if v_year is not null and (v_year < 1980 or v_year > 2100) then
      return jsonb_build_object('ok', false, 'error', 'bad_year'); end if;
    if v_seats is not null and (v_seats < 1 or v_seats > 14) then
      return jsonb_build_object('ok', false, 'error', 'bad_seats'); end if;
    update public.vehicles set
      make  = case when vb ? 'make'  then nullif(trim(vb ->> 'make'), '')  else make  end,
      model = case when vb ? 'model' then nullif(trim(vb ->> 'model'), '') else model end,
      color = case when vb ? 'color' then nullif(trim(vb ->> 'color'), '') else color end,
      plate = case when vb ? 'plate' then nullif(upper(trim(vb ->> 'plate')), '') else plate end,
      year  = case when vb ? 'year'  then v_year  else year  end,
      seats = case when vb ? 'seats' then coalesce(v_seats, seats) else seats end
    where id = p_vehicle;
  end if;

  perform public.loadq_log(null, null, 'profile_edit', p_driver, null, null, null, null, false,
    (select string_agg(k, ', ' order by k) from jsonb_object_keys(p_body) k));
  return jsonb_build_object('ok', true, 'level', case when lead then 'full' else 'basic' end);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_list_doc_submit(p_driver uuid, p_doc_type text, p_storage_path text, p_expires_on date DEFAULT NULL::date, p_doc_number text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_row public.loadq_driver_documents;
begin
  if not public.loadq_can_write_list(null) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  if not exists (select 1 from public.loadq_doc_kinds where doc_type = p_doc_type) then
    return jsonb_build_object('ok',false,'error','invalid_doc_type'); end if;
  if not exists (select 1 from public.drivers where id = p_driver) then
    return jsonb_build_object('ok',false,'error','no_such_driver'); end if;
  if split_part(p_storage_path, '/', 1) <> p_driver::text then
    return jsonb_build_object('ok',false,'error','path_must_be_under_driver_folder'); end if;

  insert into public.loadq_driver_documents
    (driver_id, doc_type, storage_path, status, expires_on, doc_number, submitted_at)
  values (p_driver, p_doc_type, p_storage_path, 'pending', p_expires_on, p_doc_number, now())
  on conflict (driver_id, doc_type) do update
    set storage_path = excluded.storage_path, status = 'pending',
        expires_on = excluded.expires_on, doc_number = excluded.doc_number,
        review_notes = null, reviewed_by = null, reviewed_at = null, submitted_at = now()
  returning * into v_row;

  perform public.loadq_log(null, null, 'doc_submit', p_driver, null, null, null, null, false, p_doc_type);
  perform public.loadq_recompute_driver_verified(p_driver);
  return jsonb_build_object('ok',true,'document_id',v_row.id,'doc_type',v_row.doc_type,'status',v_row.status);
end $function$;

-- 2) activity + overview
-- One writer's profile + every action attributed to them, newest first. A writer sees their own;
-- the lead admin (Thomas) sees anyone's. Sources: loadq_list_log (swap, absent, reinsert, move,
-- depart, seat_release, seat_paid, profile_edit, doc_submit), queue_entries.added_by (add),
-- loadq_urgence (granted / cancelled), loadq_seats.created_by (seat sold), loadq_incidents
-- (report written), loadq_incident_send (report sent), auth.users onboarded_by (new driver).
create or replace function public.loadq_writer_activity(p_writer uuid default null, p_limit int default 200, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare w uuid := coalesce(p_writer, auth.uid()); lim int := greatest(1, least(coalesce(p_limit, 200), 500));
        b timestamptz := coalesce(p_before, now() + interval '1 day');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'sign_in'); end if;
  if w <> auth.uid() and not public.loadq_sheet_is_lead() then
    return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;

  return jsonb_build_object('ok', true,
    'can_see_all', public.loadq_sheet_is_lead(),
    'writer', (select jsonb_build_object('id', d.id, 'name', d.full_name, 'phone', d.phone, 'email', d.email,
        'roles', jsonb_build_object(
          'lead', exists (select 1 from public.loadq_raffle_config c where c.lead_admin_id = d.id),
          'writer', exists (select 1 from public.loadq_list_writer x where x.driver_id = d.id),
          'urgence', exists (select 1 from public.loadq_urgence_granter g where g.driver_id = d.id),
          'raffle_admin', exists (select 1 from public.loadq_raffle_config c where d.id = any(c.raffle_admin_ids))))
      from public.drivers d where d.id = w),
    'events', coalesce((select jsonb_agg(e order by (e->>'at') desc) from (
      select to_jsonb(x) e from (
        select l.at, l.action as kind, l.driver_name as driver, l.other_driver_name as other,
               l.from_pos as "from", l.to_pos as "to", l.seats, l.by_code, l.note, l.destination as dest
          from public.loadq_list_log l where l.actor_id = w and l.at < b
        union all
        select qe.joined_at, 'add', d.full_name, null, null, qe.position, null, false, null, qe.destination_region
          from public.queue_entries qe join public.drivers d on d.id = qe.driver_id
         where qe.added_by = w and qe.driver_id <> w and qe.joined_at < b
        union all
        select u.granted_at, 'urgence', d.full_name, null, u.from_position, u.to_position, null, false, u.note, u.destination_region
          from public.loadq_urgence u join public.drivers d on d.id = u.driver_id where u.granted_by = w and u.granted_at < b
        union all
        select u.cancelled_at, 'urgence_cancel', d.full_name, null, null, null, null, false, null, u.destination_region
          from public.loadq_urgence u join public.drivers d on d.id = u.driver_id where u.cancelled_by = w and u.cancelled_at < b
        union all
        select s.created_at, 'seat_sold', d.full_name, s.passenger_name, null, null, s.seat_no, false,
               concat_ws(' · ', s.reference, (s.fare_cents / 100.0)::numeric(10,2)::text || ' $'), qe.destination_region
          from public.loadq_seats s join public.queue_entries qe on qe.id = s.entry_id join public.drivers d on d.id = qe.driver_id
         where s.created_by = w and s.created_at < b
        union all
        select i.created_at, 'incident', null, null, null, null, null, false, concat_ws(' · ', i.incident_no, i.status), null
          from public.loadq_incidents i where i.recorded_by = w and i.created_at < b
        union all
        select s.at, 'incident_sent', null, null, null, null, null, false,
               concat_ws(' · ', i.incident_no, coalesce(array_length(s.to_emails, 1), 0)::text || ' destinataire(s)', case when s.ok then null else 'échec' end), null
          from public.loadq_incident_send s join public.loadq_incidents i on i.id = s.incident_id where s.sent_by = w and s.at < b
        union all
        select au.created_at, 'onboard', d.full_name, null, null, null, null, false, null, null
          from auth.users au join public.drivers d on d.id = au.id
         where au.raw_user_meta_data ->> 'onboarded_by' = w::text and au.created_at < b
      ) x order by x.at desc limit lim) y), '[]'::jsonb));
end $$;

-- Thomas's overview: every writer, with how much they did in the last 30 days.
create or replace function public.loadq_writers_overview()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  return jsonb_build_object('ok', true, 'writers', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.full_name, 'phone', d.phone,
      'actions_30d', (select count(*) from public.loadq_list_log l where l.actor_id = d.id and l.at > now() - interval '30 days')
                   + (select count(*) from public.queue_entries qe where qe.added_by = d.id and qe.driver_id <> d.id and qe.joined_at > now() - interval '30 days')
                   + (select count(*) from public.loadq_seats s where s.created_by = d.id and s.created_at > now() - interval '30 days'),
      'last_at', (select max(l.at) from public.loadq_list_log l where l.actor_id = d.id)) order by d.full_name)
    from public.loadq_list_writer w join public.drivers d on d.id = w.driver_id), '[]'::jsonb));
end $$;

revoke all on function public.loadq_writer_activity(uuid, int, timestamptz) from public, anon;
revoke all on function public.loadq_writers_overview() from public, anon;
grant execute on function public.loadq_writer_activity(uuid, int, timestamptz) to authenticated;
grant execute on function public.loadq_writers_overview() to authenticated;
