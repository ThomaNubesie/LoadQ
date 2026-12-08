-- App speed measurement (Thomas, 2026-12-08: "yes start the measurement"). No reset of the statistics (that
-- would erase the "before"): pg_stat_statements is cumulative, so a snapshot now and another later give the
-- traffic and response times of the period in between, compared with the long-run average before today's fixes.
create table if not exists public.loadq_perf_snapshot (
  taken_at timestamptz not null default now(),
  query_key text not null,           -- the RPC name for app calls, else the first 80 chars
  calls bigint not null,
  total_ms double precision not null,
  max_ms double precision not null,
  blks_read bigint not null,
  primary key (taken_at, query_key)
);
alter table public.loadq_perf_snapshot enable row level security;
revoke all on public.loadq_perf_snapshot from anon, authenticated;

create or replace function public.loadq_perf_snapshot_take()
returns int language sql security definer set search_path to 'public', 'extensions' as $$
  with s as (
    select coalesce(substring(query from '"public"\."(loadq_[a-z0-9_]+|kolis_[a-z0-9_]+)"'),
                    substring(query from 'public\.(loadq_[a-z0-9_]+|kolis_[a-z0-9_]+)\('),
                    left(regexp_replace(query, '\s+', ' ', 'g'), 80)) k,
           calls, total_exec_time, max_exec_time, shared_blks_read
      from extensions.pg_stat_statements)
  insert into public.loadq_perf_snapshot(query_key, calls, total_ms, max_ms, blks_read)
  select k, sum(calls), sum(total_exec_time), max(max_exec_time), sum(shared_blks_read) from s group by k
  returning 1
$$;
revoke all on function public.loadq_perf_snapshot_take() from public, anon, authenticated;

select public.loadq_perf_snapshot_take();
-- One more every night at 03:00 Toronto (08:00 GMT), so each day can be compared.
select cron.schedule('loadq-perf-snapshot', '0 8 * * *', $$select public.loadq_perf_snapshot_take()$$);
