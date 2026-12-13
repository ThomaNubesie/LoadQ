-- The hand-over point, saved from the tablet.
--
-- A parcel entered at the lot rides a line to its destination but is given up at
-- a point along it — Namur, on LQ-BF3T — and that lived only in a text typed by
-- hand. loadq_seats.dropoff_note now holds it (20261213090000) and the parcel
-- receipt prints it as « Remise / Drop-off »; this is where the tablet writes it.
--
-- p_dropoff is appended LAST and defaults to null, so the tablet change is one
-- extra field.
--
-- ⚠ The old five-argument version MUST be dropped. Adding the parameter created a
-- second overload, and the sheet's existing five-named-argument call then matched
-- both — "function loadq_seat_set_details(...) is not unique" — which broke saving
-- a parcel on the live tablet until the old one was removed. Same trap as
-- loadq_admin_add (20261129120000).
drop function if exists public.loadq_seat_set_details(uuid[], text, text, text, text);

create or replace function public.loadq_seat_set_details(
  p_ids uuid[],
  p_email text default null,
  p_kind text default 'passenger',
  p_recipient_name text default null,
  p_recipient_phone text default null,
  p_dropoff text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_kind text := coalesce(nullif(p_kind, ''), 'passenger'); n int;
begin
  if v_kind not in ('passenger','parcel') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if exists (select 1 from loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_kind = 'parcel' and (nullif(btrim(coalesce(p_recipient_name, '')), '') is null) then
    return json_build_object('ok', false, 'error', 'recipient_required'); end if;
  update loadq_seats set
    kind = v_kind,
    passenger_email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), passenger_email),
    recipient_name  = case when v_kind = 'parcel' then btrim(p_recipient_name) end,
    recipient_phone = case when v_kind = 'parcel' then nullif(btrim(coalesce(p_recipient_phone, '')), '') end,
    -- A passenger has no hand-over point; switching a seat back clears it.
    -- Omitting p_dropoff on a parcel leaves whatever is already there.
    dropoff_note    = case when v_kind <> 'parcel' then null
                           when p_dropoff is null then dropoff_note
                           else nullif(btrim(p_dropoff), '') end,
    updated_at = now()
  where id = any(p_ids) and status <> 'released';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
end $$;
