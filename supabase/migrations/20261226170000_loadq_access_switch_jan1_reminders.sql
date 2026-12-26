-- 2026-12-26 (Thomas): "turn both on jan 1" — monthly-access suspension AND engagement signing switch on by date,
-- at 00:00 Toronto on 2027-01-01, without a one-off job that could fail to fire. The manual switches
-- (require_membership / require_undertaking = 'true') still turn them on early.
insert into public.loadq_settings (key, value) values
  ('membership_enforce_from',  '2027-01-01'),
  ('undertaking_enforce_from', '2027-01-01'),
  -- every driver must accept the current version once it is enforced, not only those who joined after Sept 13
  ('undertaking_required_from', '2000-01-01'),
  -- payment reminders stay silent until the announcement to drivers has gone out (Thomas approves it first)
  ('membership_reminders_on', 'false')
on conflict (key) do update set value = excluded.value, updated_at = now();

create or replace function public.loadq__enforced(p_flag text, p_from text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value::boolean from loadq_settings where key = p_flag), false)
      or coalesce(now() >= ((select nullif(value, '')::date from loadq_settings where key = p_from)::timestamp
                            at time zone 'America/Toronto'), false)
$$;

create or replace function public.loadq_require_membership()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.loadq__enforced('require_membership', 'membership_enforce_from')
$$;

create or replace function public.loadq_require_undertaking()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.loadq__enforced('require_undertaking', 'undertaking_enforce_from')
$$;

-- Reminders: one push per milestone per paid period, in the driver's language, 09:00 Toronto.
--   d3   3 days before the paid month ends      d0   last paid day
--   g1   first grace day ("suspended in 3 days") g3   last grace day ("suspended tomorrow")
--   s0   first suspended day
create table if not exists public.loadq_membership_reminders (
  driver_id  uuid not null references public.drivers(id) on delete cascade,
  paid_until date not null,
  kind       text not null,
  sent_at    timestamptz not null default now(),
  primary key (driver_id, paid_until, kind)
);
alter table public.loadq_membership_reminders enable row level security;

create or replace function public.loadq_membership_remind()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; today date := public.loadq__today_to(); k text; fr boolean;
        total text := replace(to_char(public.loadq_membership_total_cents() / 100.0, 'FM999990D00'), '.', ',');
        t text; b text;
begin
  if not coalesce((select value::boolean from loadq_settings where key = 'membership_reminders_on'), false) then
    return 0;
  end if;
  for r in
    select d.id, coalesce(d.locale, 'fr') as locale, public.loadq_membership_paid_until(d.id) as pu
      from drivers d
     where not coalesce(d.blocked, false)
       and d.push_token is not null and d.push_token <> ''
       and not (d.waiver_until > now())
       and not exists (select 1 from loadq_memberships m where m.driver_id = d.id and m.waived_at is not null)
  loop
    k := case today - r.pu
           when -3 then 'd3' when 0 then 'd0' when 1 then 'g1'
           when public.loadq_membership_grace_days() then 'g3'
           when public.loadq_membership_grace_days() + 1 then 's0' end;
    if k is null then continue; end if;
    if exists (select 1 from loadq_membership_reminders x where x.driver_id = r.id and x.paid_until = r.pu and x.kind = k) then
      continue;
    end if;
    fr := r.locale not like 'en%';
    t := case when k = 's0' then case when fr then 'Accès suspendu' else 'Access suspended' end
              else case when fr then 'Votre accès LOADQ' else 'Your LOADQ access' end end;
    b := case k
      when 'd3' then case when fr then 'Votre mois se termine le ' || to_char(r.pu, 'DD/MM') || '. Payez ' || total || ' $ dans Profil → Mon accès.'
                          else 'Your month ends on ' || to_char(r.pu, 'MM/DD') || '. Pay $' || total || ' in Profile → My access.' end
      when 'd0' then case when fr then 'Dernier jour de votre mois payé. Payez ' || total || ' $ pour continuer.'
                          else 'Last day of your paid month. Pay $' || total || ' to keep going.' end
      when 'g1' then case when fr then 'Paiement en retard : accès suspendu dans 3 jours. ' || total || ' $ par Interac, carte ou comptant.'
                          else 'Payment overdue: access suspended in 3 days. $' || total || ' by Interac, card or cash.' end
      when 'g3' then case when fr then 'Dernier jour de grâce : votre accès aux files sera suspendu demain.'
                          else 'Last grace day: your access to the lines is suspended tomorrow.' end
      else case when fr then 'Vous ne pouvez plus rejoindre une file. Payez ' || total || ' $ pour être réactivé tout de suite.'
                else 'You can no longer join a line. Pay $' || total || ' to be reinstated right away.' end end;
    perform public.loadq_push_driver(r.id, t, b, jsonb_build_object('screen', 'access'));
    insert into loadq_membership_reminders (driver_id, paid_until, kind) values (r.id, r.pu, k);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.loadq_membership_remind() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'loadq-membership-remind';
select cron.schedule('loadq-membership-remind', '0 14 * * *', $$ select public.loadq_membership_remind(); $$);
