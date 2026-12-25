-- 2026-12-25 (Thomas): an announcement must stay pending until read — counter on the app icon and on Alerts, shown when
-- the app opens, with « Plus tard » / « Marquer comme lu ». Each announcement is stored once here; each person gets an
-- `alerts` row (kind 'announce', ref = announcement key) that stays unread until they mark it read.
create table if not exists public.loadq_announcements (
  key text primary key,
  image text, title_fr text, title_en text, body_fr text, body_en text,
  link text, link_fr text, link_en text,
  created_at timestamptz not null default now()
);
alter table public.loadq_announcements enable row level security;
drop policy if exists loadq_announcements_read on public.loadq_announcements;
create policy loadq_announcements_read on public.loadq_announcements for select to authenticated using (true);
grant select on public.loadq_announcements to authenticated;

insert into public.loadq_announcements (key, image, title_fr, title_en, body_fr, body_en, link, link_fr, link_en) values (
  'new_lot_360_st_patrick',
  'https://kzjptcpjpwlxfofzhyku.supabase.co/storage/v1/object/public/marketing/loadq/new-lot-360-st-patrick-2026-12-25.png',
  'Nouveau point de départ à Ottawa', 'New Ottawa pickup point',
  E'Dès aujourd''hui, 25 décembre, tous les départs LoadQ d''Ottawa se font au 360, rue St Patrick, Ottawa.\n\nSur place : toilettes, restaurant et salle d''attente.\n\nLe stationnement Universal Grocery (140, rue George) n''est plus un point de départ LoadQ : merci de ne plus vous y présenter.',
  E'From today, December 25, all LoadQ departures from Ottawa leave from 360 St Patrick St, Ottawa.\n\nOn site: restrooms, a restaurant and a waiting area.\n\nThe Universal Grocery lot (140 George St) is no longer a LoadQ pickup point — please don''t go there.',
  'https://maps.google.com/?q=360+St+Patrick+St,+Ottawa,+ON', 'Itinéraire', 'Directions')
on conflict (key) do update set image = excluded.image, title_fr = excluded.title_fr, title_en = excluded.title_en,
  body_fr = excluded.body_fr, body_en = excluded.body_en, link = excluded.link, link_fr = excluded.link_fr, link_en = excluded.link_en;

-- the signed-in person's oldest unread announcement (with its content) + their unread alert count (for the badges)
create or replace function public.loadq_my_announcement()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.alerts a where a.user_id = auth.uid() and a.read_at is null),
    'item', (select to_jsonb(x) from (
        select a.id alert_id, n.key, n.image, n.title_fr, n.title_en, n.body_fr, n.body_en, n.link, n.link_fr, n.link_en, a.created_at
          from public.alerts a join public.loadq_announcements n on n.key = a.ref
         where a.user_id = auth.uid() and a.kind = 'announce' and a.read_at is null
         order by a.created_at limit 1) x))
$$;
revoke all on function public.loadq_my_announcement() from public, anon;
grant execute on function public.loadq_my_announcement() to authenticated;

-- send an announcement to a list of accounts (drivers and/or passengers): one unread alert each, never twice
create or replace function public.loadq__announce_to(p_key text, p_users uuid[])
returns integer language sql security definer set search_path to 'public' as $$
  with n as (select * from public.loadq_announcements where key = p_key),
  ins as (
    insert into public.alerts (user_id, kind, title, body, ref)
    select u, 'announce', n.title_fr || ' · ' || n.title_en, split_part(n.body_fr, E'\n', 1), n.key
      from unnest(p_users) u, n
     where not exists (select 1 from public.alerts a where a.user_id = u and a.kind = 'announce' and a.ref = n.key)
    returning 1)
  select count(*)::int from ins
$$;
revoke all on function public.loadq__announce_to(text, uuid[]) from public, anon, authenticated;
