-- ============================================================================
-- The raffle self-join block never worked for app joins — 2026-11-28
--
-- loadq_raffle_block_selfjoin ran with the JOINING DRIVER's rights (security invoker). Drivers
-- cannot read loadq_raffle_config (RLS), so the lookup found no raffle and the insert went
-- through: Parfait (06:03) and Symplice (06:04) joined the UG line during this morning's raffle.
-- Reproduced in a rolled-back test: "INSERTED - block did NOT fire".
--
-- Now SECURITY DEFINER, and decided by WHO adds WHOM:
--   * raffle inserts (loadq.raffle_insert = '1')            → allowed
--   * no signed-in user (server, crons, service role)       → allowed
--   * someone adding ANOTHER driver (tablet writer, admin)  → allowed
--   * a driver adding THEMSELVES between check-in opening and the raffle closing → refused
-- The window follows the config, so the two-week schedule (close 07:15) applies automatically.
-- ============================================================================
create or replace function public.loadq_raffle_block_selfjoin()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare c public.loadq_raffle_config; svc date;
begin
  if coalesce(current_setting('loadq.raffle_insert', true), '') = '1' then return new; end if;
  if auth.uid() is null then return new; end if;
  if auth.uid() is distinct from new.driver_id then return new; end if;
  select * into c from public.loadq_raffle_config where zone_id = new.zone_id and enabled and not test_mode;
  if not found then return new; end if;
  -- only the raffle's own line (other destinations at the lot join normally)
  if new.destination_region is distinct from c.destination_region then return new; end if;
  svc := (now() at time zone c.timezone)::date;
  if now() >= (svc + c.checkin_opens_local) at time zone c.timezone
     and now() < (svc + c.draw_at_local) at time zone c.timezone then
    raise exception 'raffle_in_progress: the line opens at %', to_char(c.draw_at_local, 'HH24:MI')
      using errcode = 'P0001';
  end if;
  return new;
end $function$;
