-- App-link counter (Thomas, 2026-12-01: "yes add the counter").
-- loadq.ca/get/passager — the link in the passenger receipt and the tablet's app text — keeps
-- its 2-hour, hash-only visit marks for the deferred deep link; this table keeps ONLY daily
-- totals, no address and no hash:
--   visits        every time the page is opened
--   unique_visits first visit from that network within the hour (refreshes not counted twice)
--   app_opens     the app's first open matched a visit (installed and opened from the link)
-- platform: ios | android | web (computer). link: 'passenger', or 'passenger:<src>' when the
-- link carries ?src= (e.g. a receipt-specific link, if Thomas approves changing the receipt).

create table if not exists public.loadq_link_daily (
  day           date not null,
  link          text not null,
  platform      text not null,
  visits        int  not null default 0,
  unique_visits int  not null default 0,
  app_opens     int  not null default 0,
  primary key (day, link, platform)
);
alter table public.loadq_link_daily enable row level security;

create or replace function public.loadq_link_bump(p_link text, p_platform text, p_visit boolean, p_unique boolean, p_open boolean)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.loadq_link_daily as d (day, link, platform, visits, unique_visits, app_opens)
  values ((now() at time zone 'America/Toronto')::date, left(coalesce(nullif(p_link, ''), 'passenger'), 60),
          case when p_platform in ('ios','android','web') then p_platform else 'web' end,
          p_visit::int, (p_visit and p_unique)::int, p_open::int)
  on conflict (day, link, platform) do update set
    visits = d.visits + excluded.visits, unique_visits = d.unique_visits + excluded.unique_visits,
    app_opens = d.app_opens + excluded.app_opens;
$$;
revoke all on function public.loadq_link_bump(text, text, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.loadq_link_bump(text, text, boolean, boolean, boolean) to service_role;

-- Principal admin only.
create or replace function public.loadq_link_stats(p_days int default 14)
returns json language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_sheet_is_lead() then json_build_object('ok', false, 'error', 'lead_only')
  else json_build_object('ok', true,
    'since', (select min(day) from public.loadq_link_daily),
    'days', coalesce((select json_agg(x order by x.day desc) from (
      select day, sum(visits) visits, sum(unique_visits) unique_visits, sum(app_opens) app_opens,
             sum(unique_visits) filter (where platform = 'ios') ios, sum(unique_visits) filter (where platform = 'android') android,
             sum(unique_visits) filter (where platform = 'web') web
        from public.loadq_link_daily
       where day > (now() at time zone 'America/Toronto')::date - greatest(1, least(coalesce(p_days, 14), 365))
       group by day) x), '[]'::json)) end;
$$;
revoke all on function public.loadq_link_stats(int) from public, anon;
grant execute on function public.loadq_link_stats(int) to authenticated;
