-- Incident report (Thomas, 2026-12-19: "can it do a quick check to pick up the driver?"): a plate that belongs to a LoadQ car
-- names its driver — on the tablet form (writers) and in the emailed report. By plate only, never by face.
create or replace function public.loadq_vehicle_by_plate(p_plate text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_can_write_list(null) then jsonb_build_object('ok', false)
  else coalesce((
    select jsonb_build_object('ok', true, 'found', true, 'make', initcap(v.make), 'model', v.model, 'color', v.color,
                              'driver', d.full_name, 'driver_id', d.id, 'active', v.is_active)
      from public.vehicles v left join public.drivers d on d.id = v.driver_id
     where upper(regexp_replace(coalesce(v.plate,''), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g'))
       and length(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g')) >= 4
     order by v.is_active desc, v.created_at desc limit 1),
    jsonb_build_object('ok', true, 'found', false)) end;
$$;

-- for the incident email (service only)
create or replace function public.loadq__driver_by_plate(p_plate text)
returns text language sql stable security definer set search_path to 'public' as $$
  select d.full_name from public.vehicles v join public.drivers d on d.id = v.driver_id
   where upper(regexp_replace(coalesce(v.plate,''), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g'))
     and length(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g')) >= 4
   order by v.is_active desc, v.created_at desc limit 1
$$;
revoke all on function public.loadq__driver_by_plate(text) from public, anon, authenticated;
