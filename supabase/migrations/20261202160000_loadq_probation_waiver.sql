-- Per-driver probation waiver.
--
-- Probation (20261202150000) runs from drivers.created_at, so a driver whose
-- record is new but who is not actually new to the lot gets caught. Thomas
-- waives those by hand rather than by loosening the rule for everyone.
alter table public.drivers
  add column if not exists probation_waived_at timestamptz,
  add column if not exists probation_waived_by uuid references public.drivers(id);

comment on column public.drivers.probation_waived_at is
  'Set = this driver may raffle without serving the 1-month signup probation.';

-- Eligibility: waiver replaces the signup-age test. It does NOT bypass
-- verified/blocked/active-vehicle — those still have to hold.
create or replace function public.loadq_raffle_eligible(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.drivers d
                 where d.id = p_uid
                   and coalesce(d.blocked,false) = false
                   and coalesce(d.verified,false) = true
                   and (d.probation_waived_at is not null
                        or d.created_at <= now() - interval '1 month'))
     and exists(select 1 from public.vehicles v where v.driver_id = p_uid and v.is_active);
$$;

-- A waived driver reports in_probation = false, so the home screen drops the
-- countdown card and the raffle button comes back.
create or replace function public.loadq_raffle_probation(p_uid uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when d.id is null then null else jsonb_build_object(
    'driver_id',     d.id,
    'signed_up_at',  d.created_at,
    'ends_at',       d.created_at + interval '1 month',
    'days_total',    greatest(1, extract(day from (d.created_at + interval '1 month') - d.created_at)::int),
    'days_left',     greatest(0, ceil(extract(epoch from ((d.created_at + interval '1 month') - now())) / 86400)::int),
    'in_probation',  (d.probation_waived_at is null and d.created_at > now() - interval '1 month'),
    'waived',        (d.probation_waived_at is not null),
    'verified',      coalesce(d.verified,false)
  ) end
  from public.drivers d
  where d.id = coalesce(p_uid, auth.uid());
$$;

grant execute on function public.loadq_raffle_probation(uuid) to authenticated;

-- Paul Bahati (613-816-0492, Honda Odyssey DJAA643) — record created 2026-11-23,
-- waived by Thomas 2026-12-02.
update public.drivers
   set probation_waived_at = now()
 where id = 'bbe64577-572e-4b66-bf9e-85ca37d21b66'::uuid;
