-- Incident report: typing a plate that belongs to a LoadQ car fills in make / model / colour
-- (2026-11-29). Writers only; returns the car, never the driver.
create or replace function public.loadq_vehicle_by_plate(p_plate text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_can_write_list(null) then jsonb_build_object('ok', false)
  else coalesce((
    select jsonb_build_object('ok', true, 'found', true, 'make', initcap(v.make), 'model', v.model, 'color', v.color)
      from public.vehicles v
     where upper(regexp_replace(coalesce(v.plate,''), '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g'))
       and length(regexp_replace(coalesce(p_plate,''), '[^A-Za-z0-9]', '', 'g')) >= 4
     order by v.is_active desc, v.created_at desc limit 1),
    jsonb_build_object('ok', true, 'found', false)) end;
$$;
revoke all on function public.loadq_vehicle_by_plate(text) from public, anon;
grant execute on function public.loadq_vehicle_by_plate(text) to authenticated;
