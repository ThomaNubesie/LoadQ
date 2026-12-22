-- Nobody pays before the end of summer 2027 (Thomas, 2026-12-22).
--
-- Every unblocked driver's trial now runs to 22 September 2027. 167 of 210 were
-- already lapsed — their trials ended 21 Dec — and canJoin() refuses a driver
-- whose trial has passed, so most of the fleet was locked out of joining a line.
-- The 5 blocked accounts are left alone.
--
-- (The fleet UPDATE is data, applied 2026-12-22; this file carries the rule that
-- has to outlive it.)
--
-- A new driver was given 90 days by this trigger, so anyone signing up from now
-- would lapse before the date everyone else is paid up to — in July a signup
-- would get less than the date, in June more. The trial is now whichever is
-- LATER: the 90 days they are promised, or the common end of summer. After that
-- date it goes back to being exactly 90 days, with nothing to clean up.
create or replace function public.drivers_set_default_trial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.subscription_status is null or new.subscription_status = 'trialing' then
    new.subscription_status := 'trialing';
    new.trial_ends_at := greatest(now() + interval '90 days',
                                  timestamptz '2027-09-22 00:00:00-04');
  end if;
  return new;
end $$;
