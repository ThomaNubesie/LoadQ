-- 2026-12-25 (Thomas: "even though i marked it as read, i should be able to tap it in alerts and still see the card"):
-- one of the signed-in person's announcement alerts, read or not, with its content.
create or replace function public.loadq_announcement_get(p_alert uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select to_jsonb(x) from (
    select a.id alert_id, a.read_at, n.key, n.image, n.title_fr, n.title_en, n.body_fr, n.body_en, n.link, n.link_fr, n.link_en, a.created_at
      from public.alerts a join public.loadq_announcements n on n.key = a.ref
     where a.id = p_alert and a.user_id = auth.uid() and a.kind = 'announce') x
$$;
revoke all on function public.loadq_announcement_get(uuid) from public, anon;
grant execute on function public.loadq_announcement_get(uuid) to authenticated;
