-- During the raffle window (check-in opens → draw ends) NO driver may add themselves to ANY
-- line at the raffle's lot — not only the raffle's own destination (Thomas, 2026-11-29: "block
-- every line at UG"). Writers/admins adding a driver, and the raffle's own placements
-- (loadq.raffle_insert, transaction-local), are unaffected.
create or replace function public.loadq_raffle_block_selfjoin()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare c public.loadq_raffle_config; svc date;
begin
  if coalesce(current_setting('loadq.raffle_insert', true), '') = '1' then return new; end if;
  if auth.uid() is null then return new; end if;
  if auth.uid() is distinct from new.driver_id then return new; end if;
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
