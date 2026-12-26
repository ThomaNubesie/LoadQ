-- 2026-12-26: card payment of the monthly driver access (edge function loadq-access-pay). One Stripe Checkout session
-- per link; a month is recorded once per paid session, swept every 2 minutes in case the driver never comes back.
create table if not exists public.loadq_membership_sessions (
  session_id   text primary key,
  driver_id    uuid not null references public.drivers(id) on delete cascade,
  amount_cents integer not null,
  state        text not null default 'open' check (state in ('open', 'paid', 'expired')),
  created_at   timestamptz not null default now(),
  paid_at      timestamptz
);
create index if not exists loadq_membership_sessions_open on public.loadq_membership_sessions (state, created_at);
alter table public.loadq_membership_sessions enable row level security;   -- service role only

create unique index if not exists loadq_membership_payments_card_ref
  on public.loadq_membership_payments (reference) where method = 'card';

create or replace function public.loadq_membership_card_paid(p_session text, p_driver uuid, p_amount_cents integer)
returns json language plpgsql security definer set search_path to 'public' as $$
declare r json;
begin
  if auth.uid() is not null then raise exception 'not authorized'; end if;   -- service role only
  perform 1 from loadq_membership_sessions where session_id = p_session and driver_id = p_driver for update;
  if not found then return json_build_object('ok', false, 'error', 'unknown_session'); end if;
  if exists (select 1 from loadq_membership_payments where method = 'card' and reference = p_session) then
    update loadq_membership_sessions set state = 'paid', paid_at = coalesce(paid_at, now()) where session_id = p_session;
    return json_build_object('ok', true, 'already', true);
  end if;
  r := public.loadq_record_membership_payment(p_driver, p_amount_cents, 'card', p_session);
  if (r->>'ok')::boolean then
    update loadq_membership_sessions set state = 'paid', paid_at = now() where session_id = p_session;
  end if;
  return r;
end $$;
revoke all on function public.loadq_membership_card_paid(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.loadq_membership_card_paid(text, uuid, integer) to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'loadq-access-pay-sweep';
select cron.schedule('loadq-access-pay-sweep', '*/2 * * * *', $c$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-access-pay',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
               (select decrypted_secret from vault.decrypted_secrets where name = 'edge_service_key')),
    body := '{}'::jsonb)
  where exists (select 1 from public.loadq_membership_sessions where state = 'open' and created_at > now() - interval '3 days');
$c$);

-- The principal admin is never gated by his own app (he may join from anywhere, paid or not).
create or replace function public.loadq_my_membership()
returns json language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from drivers where id = uid) then
    return json_build_object('error', 'driver_required');
  end if;
  return (public.loadq_membership_status(uid)::jsonb || jsonb_build_object(
    'is_lead',      public.loadq_sheet_is_lead(),
    'reference',    public.loadq_membership_ref(uid),
    'interac_to',   coalesce(nullif(public.loadq_setting('interac_central_to'), ''), null),
    'interac_name', coalesce(nullif(public.loadq_setting('interac_central_name'), ''), null),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('paid_at', p.paid_at, 'method', p.method,
                                   'amount_cents', p.amount_cents, 'period_to', p.period_to) order by p.paid_at desc)
                          from (select * from loadq_membership_payments where driver_id = uid
                                 order by paid_at desc limit 6) p), '[]'::jsonb)))::json;
end $$;
