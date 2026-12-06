-- Probation on the tablet (Thomas, 2026-12-06: "deploy probation on both app and tablet").
-- Until now the end date and the waiver were set by hand in SQL (20261202160000, 20261205140000).
-- The driver profile on admin.loadq.ca now shows it to any list writer, and an admin can:
--   set_end  → probation ends on a chosen day (local midnight, America/Toronto); clears a waiver
--   default  → back to signup + 1 month
--   waive    → no probation (still needs verified / not blocked / active vehicle to raffle)
--   unwaive  → probation applies again
create or replace function public.loadq_sheet_driver_probation(p_driver uuid, p_action text default null, p_until date default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_name text;
begin
  if not public.loadq_can_write_list(null) then return jsonb_build_object('ok', false, 'error', 'not_a_list_writer'); end if;
  select full_name into v_name from public.drivers where id = p_driver;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if p_action is not null then
    if not public.loadq_is_admin() then return jsonb_build_object('ok', false, 'error', 'admin_only'); end if;
    if p_action = 'set_end' then
      if p_until is null then return jsonb_build_object('ok', false, 'error', 'date_required'); end if;
      update public.drivers set probation_ends_at = (p_until::timestamp at time zone 'America/Toronto'),
             probation_waived_at = null, probation_waived_by = null where id = p_driver;
    elsif p_action = 'default' then
      update public.drivers set probation_ends_at = null where id = p_driver;
    elsif p_action = 'waive' then
      update public.drivers set probation_waived_at = now(), probation_waived_by = auth.uid() where id = p_driver;
    elsif p_action = 'unwaive' then
      update public.drivers set probation_waived_at = null, probation_waived_by = null where id = p_driver;
    else
      return jsonb_build_object('ok', false, 'error', 'bad_action');
    end if;
    perform public.loadq_log(null, null, 'profile_edit', p_driver, null, null, null, null, false,
      'Probation : ' || p_action || coalesce(' ' || p_until::text, ''));
  end if;

  return jsonb_build_object('ok', true, 'can_edit', public.loadq_is_admin(),
    'probation', public.loadq_probation_days(p_driver));   -- 20261206030000: + days departed / at lot / absent
end $$;
revoke all on function public.loadq_sheet_driver_probation(uuid, text, date) from public, anon;
grant execute on function public.loadq_sheet_driver_probation(uuid, text, date) to authenticated;
