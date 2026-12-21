-- PTC licence (City of Ottawa): a PTC vehicle carries at most 6 passengers + the driver. Thomas 2026-12-20: "cap at 6
-- seats" — vehicles with more seats stay, but no car is ever sold more than 6 passenger seats. loadq_cap_seats returns
-- seats INCLUDING the driver (callers subtract 1), so the ceiling is 7. Used by every seat / board function.
create or replace function public.loadq_cap_seats(p_seats integer, p_cap integer)
returns integer language sql immutable as $function$
  select case when p_seats is null then null
              else least(p_seats, 7, coalesce(p_cap + 1, 7)) end;
$function$;
