-- 2026-12-24 (Thomas): "on tablet every interac should go to one account. i should be able to enter that account and
-- set it to on or off. when on thats what is sent in the text. when off, the drivers selected method."
-- The central account lives in loadq_settings (editable by the principal admin from admin.loadq.ca/settings), instead
-- of only the KOLIS_INTERAC_ADDRESS secret (kept as the fallback when the setting is empty).
--   interac_central_to    the e-Transfer destination (email or phone) shown in every Interac text when central is on
--   interac_central_name  the account holder's name shown next to it (optional)
--   interac_to_driver     existing switch: 'false' = central ON, 'true' = each driver's own Interac (central OFF)
insert into public.loadq_settings (key, value) values ('interac_central_to', ''), ('interac_central_name', '')
on conflict (key) do nothing;

create or replace function public.loadq_interac_central_get()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when not (public.loadq_sheet_is_lead() or public.loadq_is_admin())
    then jsonb_build_object('ok', false, 'error', 'forbidden')
    else jsonb_build_object('ok', true,
      'on', lower(coalesce(public.loadq_setting('interac_to_driver'), 'false')) <> 'true',
      'to', coalesce(public.loadq_setting('interac_central_to'), ''),
      'name', coalesce(public.loadq_setting('interac_central_name'), ''),
      'can_edit', public.loadq_sheet_is_lead(),
      'pending_seats', (select count(*) from public.loadq_seats where status = 'awaiting' and pay_intent = 'interac'))
  end
$$;
revoke all on function public.loadq_interac_central_get() from public, anon;
grant execute on function public.loadq_interac_central_get() to authenticated;

create or replace function public.loadq_interac_central_set(p_on boolean, p_to text, p_name text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_to text := btrim(coalesce(p_to, '')); v_digits text; v_moved int := 0;
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  -- an email, or a phone number (10+ digits, stored as digits)
  if v_to <> '' then
    if position('@' in v_to) > 0 then
      v_to := lower(v_to);
      if v_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'bad_email'); end if;
    else
      v_digits := regexp_replace(v_to, '\D', '', 'g');
      if length(v_digits) < 10 then return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
      v_to := v_digits;
    end if;
  end if;
  if p_on and v_to = '' then return jsonb_build_object('ok', false, 'error', 'account_required'); end if;

  insert into public.loadq_settings (key, value, updated_at) values
    ('interac_central_to', v_to, now()),
    ('interac_central_name', btrim(coalesce(p_name, '')), now()),
    ('interac_to_driver', case when p_on then 'false' else 'true' end, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();

  -- Seats already waiting for an Interac payment follow the switch, so the next text sent for them is right.
  -- Central = LoadQ collects (normal seat fee); driver = paid to the driver directly (no fee), as loadq_seat_set_intent does.
  update public.loadq_seats
     set paid_to_driver = not p_on,
         fee_cents = case when p_on then public.loadq_seat_fee_cents() else 0 end,
         updated_at = now()
   where status = 'awaiting' and pay_intent = 'interac' and paid_to_driver is distinct from (not p_on);
  get diagnostics v_moved = row_count;

  perform public.loadq_log(null, null, 'profile_edit', null, null, null, null, null, false,
    'Interac central : ' || case when p_on then 'ON → ' || v_to else 'OFF (méthode du chauffeur)' end);
  return jsonb_build_object('ok', true, 'on', p_on, 'to', v_to, 'name', btrim(coalesce(p_name, '')), 'seats_switched', v_moved);
end $$;
revoke all on function public.loadq_interac_central_set(boolean, text, text) from public, anon;
grant execute on function public.loadq_interac_central_set(boolean, text, text) to authenticated;
