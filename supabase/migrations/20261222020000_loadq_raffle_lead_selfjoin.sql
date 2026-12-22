-- 2026-12-22 (Thomas, "yes"): the morning raffle lock (05:00 → draw end) stops a driver adding HIMSELF to the line.
-- The principal admin is now exempt; everyone else, list writers included, is still blocked from self-joining.
CREATE OR REPLACE FUNCTION public.loadq_raffle_block_selfjoin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.loadq_raffle_config; svc date;
begin
  if coalesce(current_setting('loadq.raffle_insert', true), '') = '1' then return new; end if;
  if auth.uid() is null then return new; end if;
  if auth.uid() is distinct from new.driver_id then return new; end if;
  -- 2026-12-22 (Thomas): the principal admin may put himself on a line during the raffle.
  if public.loadq_sheet_is_lead() then return new; end if;
  select * into c from public.loadq_raffle_config where zone_id = new.zone_id and enabled and not test_mode;
  if not found then return new; end if;
  svc := (now() at time zone c.timezone)::date;
  if now() >= (svc + c.checkin_opens_local) at time zone c.timezone
     and now() < (svc + c.draw_at_local) at time zone c.timezone then
    raise exception 'raffle_in_progress: the line opens at %', to_char(c.draw_at_local, 'HH24:MI')
      using errcode = 'P0001';
  end if;
  return new;
end $function$;
