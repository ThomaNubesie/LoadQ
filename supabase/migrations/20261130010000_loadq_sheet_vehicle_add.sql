-- Tablet: add a car for a driver, and choose which of their cars they use on the line
-- (Thomas, 2026-11-30). Writers (loadq_can_write_list). vehicles.seats counts the driver
-- (an Odyssey is 7 = 6 passengers) — the same convention as the app and loadq_cap_seats.

create or replace function public.loadq_sheet_vehicle_use(p_driver uuid, p_vehicle uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  if not exists (select 1 from public.vehicles where id = p_vehicle and driver_id = p_driver) then
    return jsonb_build_object('ok', false, 'error', 'vehicle_not_found'); end if;
  update public.vehicles set is_active = true where id = p_vehicle;
  insert into public.loadq_driver_default_vehicle (driver_id, vehicle_id) values (p_driver, p_vehicle)
  on conflict (driver_id) do update set vehicle_id = excluded.vehicle_id;
  -- the car on their current place in line, unless seats are already sold in it
  select qe.* into e from public.queue_entries qe where qe.driver_id = p_driver and qe.status in ('waiting','loading','standby','paused') limit 1;
  if e.id is not null then
    if coalesce(e.seats_boarded, 0) > 0 or exists (select 1 from public.loadq_seats s where s.entry_id = e.id and s.status <> 'released') then
      return jsonb_build_object('ok', true, 'on_line', false, 'reason', 'seats_sold');
    end if;
    update public.queue_entries set vehicle_id = p_vehicle where id = e.id;
    perform public.loadq_log(e.zone_id, e.destination_region, 'vehicle_change', p_driver, null, e.position, null, null, false,
      (select concat_ws(' ', make, model, plate) from public.vehicles where id = p_vehicle));
    return jsonb_build_object('ok', true, 'on_line', true);
  end if;
  return jsonb_build_object('ok', true, 'on_line', false);
end $$;

create or replace function public.loadq_sheet_vehicle_add(p_driver uuid, p_make text, p_model text, p_color text,
  p_plate text, p_seats int, p_use_now boolean default true)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_plate text; v_name text; v_type text; r jsonb;
begin
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select full_name into v_name from public.drivers where id = p_driver;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if nullif(btrim(coalesce(p_make, '')), '') is null then return jsonb_build_object('ok', false, 'error', 'make_required'); end if;
  if coalesce(p_seats, 0) < 2 or p_seats > 15 then return jsonb_build_object('ok', false, 'error', 'bad_seats'); end if;
  v_plate := coalesce(nullif(upper(btrim(coalesce(p_plate, ''))), ''),
                      upper(regexp_replace(split_part(v_name, ' ', 1), '[^A-Za-z]', '', 'g')) || '-TEMP');
  v_type := case when p_seats >= 10 then 'minibus' when p_seats >= 7 then 'van' when p_seats <= 5 then 'sedan' else 'suv' end;
  insert into public.vehicles (driver_id, type, make, model, color, plate, seats, is_active)
  values (p_driver, v_type, upper(btrim(p_make)), coalesce(nullif(btrim(coalesce(p_model, '')), ''), '(non précisé)'),
          nullif(btrim(coalesce(p_color, '')), ''), v_plate, p_seats, true)
  returning id into v_id;
  perform public.loadq_log(null, null, 'vehicle_add', p_driver, null, null, null, p_seats, false, concat_ws(' ', p_make, p_model, v_plate));
  if p_use_now then r := public.loadq_sheet_vehicle_use(p_driver, v_id); end if;
  return jsonb_build_object('ok', true, 'vehicle_id', v_id, 'plate', v_plate, 'use', r);
end $$;

revoke all on function public.loadq_sheet_vehicle_use(uuid, uuid) from public, anon;
revoke all on function public.loadq_sheet_vehicle_add(uuid, text, text, text, text, int, boolean) from public, anon;
grant execute on function public.loadq_sheet_vehicle_use(uuid, uuid) to authenticated;
grant execute on function public.loadq_sheet_vehicle_add(uuid, text, text, text, text, int, boolean) to authenticated;
