-- Negative reviews flagged on the tablet (Thomas, 2026-12-10: "if negative reviews come in i want them to show on avis on
-- tablet with red counter"). Negative = 1 or 2 stars. The counter = negative reviews since this admin last opened « Avis ».
create table if not exists public.loadq_reviews_seen (
  user_id uuid primary key references public.drivers(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.loadq_reviews_seen enable row level security;
revoke all on public.loadq_reviews_seen from anon, authenticated;

create or replace function public.loadq_reviews_alert()
returns json language sql stable security definer set search_path to 'public' as $$
  select case when not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then json_build_object('ok', false) else
    json_build_object('ok', true,
      'new_negative', (select count(*) from public.loadq__driver_review_rows() r
                        where r.stars <= 2 and r.at > coalesce((select seen_at from public.loadq_reviews_seen where user_id = auth.uid()), '-infinity')),
      'negative_total', (select count(*) from public.loadq__driver_review_rows() r where r.stars <= 2)) end
$$;
revoke all on function public.loadq_reviews_alert() from public, anon;
grant execute on function public.loadq_reviews_alert() to authenticated;

create or replace function public.loadq_reviews_mark_seen()
returns json language plpgsql security definer set search_path to 'public' as $$
begin
  if not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then return json_build_object('ok', false); end if;
  insert into public.loadq_reviews_seen (user_id, seen_at) values (auth.uid(), now())
  on conflict (user_id) do update set seen_at = now();
  return json_build_object('ok', true);
end $$;
revoke all on function public.loadq_reviews_mark_seen() from public, anon;
grant execute on function public.loadq_reviews_mark_seen() to authenticated;
