-- Download-link visits by country (Thomas, 2026-12-18: "how many people out of Canada…" → "yes add country tracking").
-- The visitor's country comes from the network (Cloudflare's two-letter code); nothing personal is stored.
create table if not exists public.loadq_link_country_daily (
  day date not null,
  link text not null,
  platform text not null,
  country text not null,
  visits int not null default 0,
  unique_visits int not null default 0,
  primary key (day, link, platform, country)
);
alter table public.loadq_link_country_daily enable row level security;
revoke all on public.loadq_link_country_daily from anon, authenticated;

create or replace function public.loadq_link_bump_country(p_link text, p_platform text, p_country text, p_visit boolean, p_unique boolean)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.loadq_link_country_daily as d (day, link, platform, country, visits, unique_visits)
  values ((now() at time zone 'America/Toronto')::date, left(coalesce(nullif(p_link, ''), 'passenger'), 60),
          case when p_platform in ('ios','android','web') then p_platform else 'web' end,
          upper(left(coalesce(nullif(btrim(p_country), ''), '??'), 2)), p_visit::int, (p_visit and p_unique)::int)
  on conflict (day, link, platform, country) do update set
    visits = d.visits + excluded.visits, unique_visits = d.unique_visits + excluded.unique_visits;
$$;
revoke all on function public.loadq_link_bump_country(text, text, text, boolean, boolean) from public, anon, authenticated;
