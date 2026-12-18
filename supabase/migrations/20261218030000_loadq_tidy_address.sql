-- Drop-off addresses tidied when saved (Thomas, 2026-12-18: "2097avenue mercier Montreal" on a receipt): a space between a
-- street number and the word glued to it ("2097avenue" → "2097 avenue"), spaces collapsed, ends trimmed. Only 2+ digits
-- followed by 2+ letters, so a postal code (H2X 1Y4) or a unit (12B) is left alone. Existing addresses fixed too.
create or replace function public.loadq__tidy_address(a text)
returns text language sql immutable set search_path to 'public' as $$
  select nullif(btrim(regexp_replace(regexp_replace(coalesce(a, ''), '([0-9]{2,})([[:alpha:]]{2,})', '\1 \2', 'g'), '\s+', ' ', 'g')), '')
$$;

CREATE OR REPLACE FUNCTION public.loadq_seat_set_parcel(p_ids uuid[], p_dropoff_zone text, p_address text, p_payer text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  if p_payer is not null and p_payer not in ('sender', 'recipient', 'split') then return json_build_object('ok', false, 'error', 'bad_payer'); end if;
  if exists (select 1 from public.loadq_seats s where s.id = any(p_ids) and not public.loadq_seat_may_manage(s.entry_id)) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_dropoff_zone is not null and not exists (select 1 from public.zones where id = p_dropoff_zone) then
    return json_build_object('ok', false, 'error', 'bad_lot'); end if;
  update public.loadq_seats set parcel_dropoff_zone = p_dropoff_zone, parcel_dropoff_address = public.loadq__tidy_address(p_address),
         parcel_payer = p_payer, updated_at = now()
   where id = any(p_ids) and kind = 'parcel';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'updated', n);
end $function$;

update public.loadq_seats set parcel_dropoff_address = public.loadq__tidy_address(parcel_dropoff_address)
 where parcel_dropoff_address is distinct from public.loadq__tidy_address(parcel_dropoff_address);
