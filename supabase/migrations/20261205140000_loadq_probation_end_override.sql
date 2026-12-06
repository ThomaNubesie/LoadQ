-- Per-driver probation end date.
--
-- 20261202160000 gave us a waiver (skip probation entirely). This is the middle
-- setting Thomas actually wanted first: keep the driver on probation, but end it
-- on a date he picks. Set it and both the gate and the countdown read it instead
-- of created_at + 1 month; leave it null and nothing changes.
alter table public.drivers
  add column if not exists probation_ends_at timestamptz;

comment on column public.drivers.probation_ends_at is
  'Overrides the default created_at + 1 month end of raffle probation for this driver.';

-- One definition of "when does probation end", used by both functions below.
create or replace function public.loadq_probation_end(p_uid uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce(d.probation_ends_at, d.created_at + interval '1 month')
  from public.drivers d where d.id = p_uid;
$$;

create or replace function public.loadq_raffle_eligible(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.drivers d
                 where d.id = p_uid
                   and coalesce(d.blocked,false) = false
                   and coalesce(d.verified,false) = true
                   and (d.probation_waived_at is not null
                        or public.loadq_probation_end(d.id) <= now()))
     and exists(select 1 from public.vehicles v where v.driver_id = p_uid and v.is_active);
$$;

-- days_total spans signup → the real end date, so a shortened probation draws a
-- ring of the right length ("day 4 of 7") rather than a 31-day ring stopping early.
create or replace function public.loadq_raffle_probation(p_uid uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when d.id is null then null else jsonb_build_object(
    'driver_id',     d.id,
    'signed_up_at',  d.created_at,
    'ends_at',       public.loadq_probation_end(d.id),
    'days_total',    greatest(1, ceil(extract(epoch from (public.loadq_probation_end(d.id) - d.created_at)) / 86400)::int),
    'days_left',     greatest(0, ceil(extract(epoch from (public.loadq_probation_end(d.id) - now())) / 86400)::int),
    'in_probation',  (d.probation_waived_at is null and public.loadq_probation_end(d.id) > now()),
    'waived',        (d.probation_waived_at is not null),
    'shortened',     (d.probation_ends_at is not null),
    'verified',      coalesce(d.verified,false)
  ) end
  from public.drivers d
  where d.id = coalesce(p_uid, auth.uid());
$$;

grant execute on function public.loadq_raffle_probation(uuid) to authenticated;

-- Blaise Niragira (343-297-2384, Subaru Forester DLHB232, signed up 2026-12-02):
-- probation ends Wednesday 9 December 2026, local midnight, so he can check in
-- for that morning's raffle at 05:00.
update public.drivers
   set probation_ends_at = timestamptz '2026-12-09 00:00:00-05'
 where id = '25e92820-9d39-4d85-baf2-4b1f07d02668'::uuid;
