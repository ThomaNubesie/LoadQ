-- Tablet sheet: tap a driver → their profile (2026-11-28, Thomas: "when i click on driver i
-- should be able to see their profile. make full changes if it is me and everyone else is
-- basic changes"; basic = phone + vehicle).
--
--   * any list writer may VIEW the profile and change the phone + the vehicle
--     (plate, make, model, year, colour, seats);
--   * only the LEAD admin (loadq_raffle_config.lead_admin_id — Thomas) may also change the
--     name (old name kept in previous_name), email, verified and blocked.
-- The split is enforced HERE, field by field; the page only hides what you can't change.

create or replace function public.loadq_sheet_is_lead()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null
     and exists (select 1 from public.loadq_raffle_config where lead_admin_id = auth.uid());
$$;

create or replace function public.loadq_sheet_driver_get(p_driver uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d public.drivers;
begin
  if not public.loadq_can_write_list(null) then
    return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select * into d from public.drivers where id = p_driver;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object(
    'ok', true,
    'level', case when public.loadq_sheet_is_lead() then 'full' else 'basic' end,
    'driver', jsonb_build_object(
      'id', d.id, 'full_name', d.full_name, 'previous_name', d.previous_name,
      'phone', d.phone, 'email', d.email, 'avatar_url', d.avatar_url,
      'verified', coalesce(d.verified, false), 'blocked', coalesce(d.blocked, false),
      'rating_avg', d.rating_avg, 'rating_count', d.rating_count,
      'service_city', d.service_city, 'created_at', d.created_at),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'make', v.make, 'model', v.model, 'year', v.year, 'color', v.color,
        'plate', v.plate, 'seats', v.seats, 'is_active', v.is_active) order by v.is_active desc, v.created_at desc)
      from public.vehicles v where v.driver_id = d.id), '[]'::jsonb)
  );
end $$;

-- p_body keys (all optional; absent = unchanged):
--   basic: phone, vehicle {make, model, year, color, plate, seats}
--   full : full_name, email, verified, blocked
create or replace function public.loadq_sheet_driver_update(p_driver uuid, p_vehicle uuid, p_body jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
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

  return jsonb_build_object('ok', true, 'level', case when lead then 'full' else 'basic' end);
end $$;

revoke all on function public.loadq_sheet_driver_get(uuid) from public, anon;
revoke all on function public.loadq_sheet_driver_update(uuid, uuid, jsonb) from public, anon;
revoke all on function public.loadq_sheet_is_lead() from public, anon;
grant execute on function public.loadq_sheet_driver_get(uuid) to authenticated;
grant execute on function public.loadq_sheet_driver_update(uuid, uuid, jsonb) to authenticated;
grant execute on function public.loadq_sheet_is_lead() to authenticated;
