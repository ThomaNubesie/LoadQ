-- One month of probation before a new driver can raffle.
--
-- Counted from drivers.created_at, i.e. signup, which is what Thomas asked for and
-- the only date on the table — there is no verified_at. Note the consequence: a
-- driver who signed up long ago but was verified yesterday is already past
-- probation. If probation should instead start at APPROVAL, add verified_at, stamp
-- it when `verified` flips, and change the interval below to read from it.
create or replace function public.loadq_raffle_eligible(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.drivers d
                 where d.id = p_uid
                   and coalesce(d.blocked,false) = false
                   and coalesce(d.verified,false) = true
                   and d.created_at <= now() - interval '1 month')
     and exists(select 1 from public.vehicles v where v.driver_id = p_uid and v.is_active);
$$;

-- What the app needs to draw the countdown: when probation ends and whether it is
-- still running. Kept separate from loadq_raffle_status so the HOME screen can ask
-- without pulling the whole raffle round.
create or replace function public.loadq_raffle_probation(p_uid uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when d.id is null then null else jsonb_build_object(
    'driver_id',     d.id,
    'signed_up_at',  d.created_at,
    'ends_at',       d.created_at + interval '1 month',
    'days_total',    greatest(1, extract(day from (d.created_at + interval '1 month') - d.created_at)::int),
    'days_left',     greatest(0, ceil(extract(epoch from ((d.created_at + interval '1 month') - now())) / 86400)::int),
    'in_probation',  (d.created_at > now() - interval '1 month'),
    'verified',      coalesce(d.verified,false)
  ) end
  from public.drivers d
  where d.id = coalesce(p_uid, auth.uid());
$$;

grant execute on function public.loadq_raffle_probation(uuid) to authenticated;
