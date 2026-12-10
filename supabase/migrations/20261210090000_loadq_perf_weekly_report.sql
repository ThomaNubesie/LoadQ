-- Weekly speed report (Thomas, 2026-12-10: "yes set up the weekly report"). Every Monday 07:10 (Toronto) an email to
-- loadq_settings.digest_email_to: the last 7 days vs the 7 before vs the average before the 2026-12-08 fixes —
-- queries per minute, average and slowest response, disk reads per minute, the 5 heaviest queries.
-- Built from the nightly snapshots (loadq_perf_snapshot, job loadq-perf-snapshot). Each report is kept.

create table if not exists public.loadq_perf_reports (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  report jsonb not null,
  emailed boolean not null default false
);
alter table public.loadq_perf_reports enable row level security;
revoke all on public.loadq_perf_reports from anon, authenticated;

-- One window between two snapshots: per-minute volume, average ms, disk blocks/min, slowest new max, heaviest 5.
create or replace function public.loadq__perf_window(p_a timestamptz, p_b timestamptz)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with a as (select * from loadq_perf_snapshot where taken_at = p_a),
       b as (select * from loadq_perf_snapshot where taken_at = p_b),
       d as (select b.query_key k, greatest(b.calls - coalesce(a.calls, 0), 0) c, greatest(b.total_ms - coalesce(a.total_ms, 0), 0) ms,
                    greatest(b.blks_read - coalesce(a.blks_read, 0), 0) r, case when b.max_ms > coalesce(a.max_ms, 0) then b.max_ms end mx
               from b left join a on a.query_key = b.query_key),
       m as (select greatest(extract(epoch from p_b - p_a) / 60, 1) mins)
  select jsonb_build_object(
    'from', p_a, 'to', p_b, 'days', round((extract(epoch from p_b - p_a) / 86400)::numeric, 1),
    'qpm', round(((select sum(c) from d) / m.mins)::numeric, 1),
    'avg_ms', round(((select sum(ms) from d) / nullif((select sum(c) from d), 0))::numeric, 2),
    'disk_pm', round(((select sum(r) from d) / m.mins)::numeric, 1),
    'worst_ms', round((select max(mx) from d)::numeric),
    'top', (select jsonb_agg(t) from (select left(k, 60) query, round((ms / 1000)::numeric) seconds, c calls, round((ms / nullif(c, 0))::numeric, 1) avg_ms
                                        from d order by ms desc limit 5) t))
  from m
$$;
revoke all on function public.loadq__perf_window(timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.loadq_perf_weekly_report()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_last timestamptz; v_wk timestamptz; v_prev timestamptz; v_base timestamptz; v_reset timestamptz;
        r jsonb; this_w jsonb; prev_w jsonb; before jsonb; html text; line text; t jsonb;
begin
  select max(taken_at), min(taken_at) into v_last, v_base from loadq_perf_snapshot;
  select stats_reset into v_reset from extensions.pg_stat_statements_info;
  -- the window: ~7 days back from the latest snapshot (or the oldest one after the baseline)
  select coalesce(max(taken_at) filter (where taken_at <= v_last - interval '6 days 20 hours'),
                  min(taken_at) filter (where taken_at > v_base))
    into v_wk from loadq_perf_snapshot;
  select max(taken_at) into v_prev from loadq_perf_snapshot where taken_at <= v_wk - interval '6 days 20 hours' and taken_at > v_base;
  this_w := public.loadq__perf_window(v_wk, v_last);
  prev_w := case when v_prev is not null then public.loadq__perf_window(v_prev, v_wk) end;
  select jsonb_build_object('qpm', round((sum(calls) / (extract(epoch from v_base - v_reset) / 60))::numeric, 1),
                            'avg_ms', round((sum(total_ms) / nullif(sum(calls), 0))::numeric, 2),
                            'disk_pm', round((sum(blks_read) / (extract(epoch from v_base - v_reset) / 60))::numeric, 1),
                            'worst_ms', round(max(max_ms)::numeric))
    into before from loadq_perf_snapshot where taken_at = v_base;

  line := '';
  for t in select * from jsonb_array_elements(coalesce(this_w->'top', '[]'::jsonb)) loop
    line := line || format('<tr><td style="padding:4px 8px">%s</td><td style="padding:4px 8px;text-align:right">%s s</td><td style="padding:4px 8px;text-align:right">%s</td><td style="padding:4px 8px;text-align:right">%s ms</td></tr>',
      replace(replace(t->>'query', '<', '&lt;'), '>', '&gt;'), t->>'seconds', t->>'calls', t->>'avg_ms');
  end loop;
  html := format($h$
<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#15171C;max-width:640px">
  <div style="font-size:22px;font-weight:900;letter-spacing:.5px">LOAD<span style="color:#FF8A1A">Q</span> · Vitesse de la semaine</div>
  <div style="color:#4A5260;font-size:13px;margin:4px 0 14px">Du %s au %s (%s jours) · comparé à la semaine précédente et à la moyenne d'avant les correctifs du 8 décembre.</div>
  <table style="border-collapse:collapse;font-size:14px">
    <tr style="color:#8A909C;font-size:12px"><th style="text-align:left;padding:4px 8px"></th><th style="padding:4px 8px">Cette semaine</th><th style="padding:4px 8px">Semaine d'avant</th><th style="padding:4px 8px">Avant (moyenne)</th></tr>
    <tr><td style="padding:4px 8px">Temps de réponse moyen</td><td style="padding:4px 8px;text-align:right"><b>%s ms</b></td><td style="padding:4px 8px;text-align:right">%s</td><td style="padding:4px 8px;text-align:right">%s ms</td></tr>
    <tr><td style="padding:4px 8px">Requête la plus lente</td><td style="padding:4px 8px;text-align:right"><b>%s ms</b></td><td style="padding:4px 8px;text-align:right">%s</td><td style="padding:4px 8px;text-align:right">%s ms</td></tr>
    <tr><td style="padding:4px 8px">Lectures disque / min</td><td style="padding:4px 8px;text-align:right"><b>%s</b></td><td style="padding:4px 8px;text-align:right">%s</td><td style="padding:4px 8px;text-align:right">%s</td></tr>
    <tr><td style="padding:4px 8px">Requêtes / min</td><td style="padding:4px 8px;text-align:right"><b>%s</b></td><td style="padding:4px 8px;text-align:right">%s</td><td style="padding:4px 8px;text-align:right">%s</td></tr>
  </table>
  <div style="font-weight:800;margin:18px 0 6px">Les 5 plus lourdes cette semaine</div>
  <table style="border-collapse:collapse;font-size:12.5px"><tr style="color:#8A909C"><th style="text-align:left;padding:4px 8px">Requête</th><th style="padding:4px 8px">Temps total</th><th style="padding:4px 8px">Appels</th><th style="padding:4px 8px">Moyenne</th></tr>%s</table>
  <div style="color:#8A909C;font-size:12px;margin-top:16px">Rapport automatique, chaque lundi. Plus de requêtes n'est pas un ralentissement : c'est l'activité (mises à jour en direct, tablette, app). À surveiller : le temps moyen et la plus lente.</div>
</div>$h$,
    to_char(v_wk at time zone 'America/Toronto', 'DD/MM'), to_char(v_last at time zone 'America/Toronto', 'DD/MM'), this_w->>'days',
    this_w->>'avg_ms', coalesce((prev_w->>'avg_ms') || ' ms', '—'), before->>'avg_ms',
    this_w->>'worst_ms', coalesce((prev_w->>'worst_ms') || ' ms', '—'), before->>'worst_ms',
    this_w->>'disk_pm', coalesce(prev_w->>'disk_pm', '—'), before->>'disk_pm',
    this_w->>'qpm', coalesce(prev_w->>'qpm', '—'), before->>'qpm',
    line);
  r := jsonb_build_object('this_week', this_w, 'previous_week', prev_w, 'before', before, 'html', html);
  return r;
end $$;
revoke all on function public.loadq_perf_weekly_report() from public, anon, authenticated;

-- Build, keep, and email it.
create or replace function public.loadq_perf_weekly_send()
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; v_id bigint; v_to text := public.loadq_setting('digest_email_to'); v_key text;
begin
  r := public.loadq_perf_weekly_report();
  insert into loadq_perf_reports (report) values (r) returning id into v_id;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  if v_to is not null and v_key is not null then
    perform net.http_post(
      url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
      body := jsonb_build_object('to', v_to,
        'subject', 'LOADQ — vitesse de la semaine (' || to_char(now() at time zone 'America/Toronto', 'DD/MM') || ')',
        'html', r->>'html'),
      timeout_milliseconds := 30000);
    update loadq_perf_reports set emailed = true where id = v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.loadq_perf_weekly_send() from public, anon, authenticated;

-- Mondays 07:10 Toronto (12:10 GMT in winter, 11:10 in summer — 12:10 GMT stays a Monday morning either way).
select cron.schedule('loadq-perf-weekly', '10 12 * * 1', $$select public.loadq_perf_weekly_send()$$);
