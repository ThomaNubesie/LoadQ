-- Every text LoadQ sends to a customer, driver or writer is logged (Thomas, 2026-11-29: "track
-- all"). Written by the senders (service role): loadq-seat-interac, loadq-passenger-receipt,
-- loadq-send-sms, loadq-writer-phone-login. Kind + number + reference + Twilio id/status — never
-- the message body (sign-in codes must not be stored). The lead admin reads it.
create table if not exists public.loadq_sms_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  kind       text not null,            -- interac_card | receipt | driver_signin | pay_link | login_code | other
  to_digits  text,                     -- last 10 digits
  reference  text,
  sid        text,
  ok         boolean not null default true,
  mms        boolean not null default false,
  error      text,
  sent_by    uuid                      -- the writer who triggered it, when known
);
create index if not exists loadq_sms_log_at on public.loadq_sms_log (at desc);
alter table public.loadq_sms_log enable row level security;

-- Counts per day and kind, and the latest texts (lead admin only).
create or replace function public.loadq_sms_stats(p_days int default 14)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  return jsonb_build_object('ok', true,
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'kind', kind, 'sent', n, 'failed', f) order by d desc, kind)
      from (select (at at time zone 'America/Toronto')::date d, kind, count(*) filter (where ok) n, count(*) filter (where not ok) f
              from public.loadq_sms_log where at > now() - make_interval(days => greatest(1, least(p_days, 90))) group by 1, 2) x), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'to', '…' || right(coalesce(to_digits, ''), 4),
        'reference', reference, 'ok', ok, 'mms', mms) order by at desc)
      from (select * from public.loadq_sms_log order by at desc limit 40) y), '[]'::jsonb));
end $$;
revoke all on function public.loadq_sms_stats(int) from public, anon;
grant execute on function public.loadq_sms_stats(int) to authenticated;
