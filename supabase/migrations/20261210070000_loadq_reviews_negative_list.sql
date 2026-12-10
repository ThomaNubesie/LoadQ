-- « Avis »: list of negative reviews (1–2 stars) across drivers, for the red section at the top (2026-12-10).
create or replace function public.loadq_driver_reviews(p_driver uuid default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not (public.loadq_sheet_is_lead() or public.loadq_is_admin()) then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  return json_build_object('ok', true,
    'drivers', case when p_driver is not null then null else coalesce((
      select json_agg(x order by x.reviews desc, x.avg_stars desc) from (
        select r.driver_id, d.full_name as name, count(*) as reviews, round(avg(r.stars)::numeric, 2) as avg_stars,
               array[count(*) filter (where r.stars = 1), count(*) filter (where r.stars = 2), count(*) filter (where r.stars = 3),
                     count(*) filter (where r.stars = 4), count(*) filter (where r.stars = 5)] as by_star,
               count(*) filter (where nullif(btrim(coalesce(r.comment, '')), '') is not null) as with_comment,
               max(r.at) as last_at
          from public.loadq__driver_review_rows() r join public.drivers d on d.id = r.driver_id
         group by r.driver_id, d.full_name) x), '[]'::json) end,
    -- 2026-12-10: the negative ones (1–2 stars), every driver, newest first — top of « Avis »
    'negative', case when p_driver is not null then null else coalesce((
      select json_agg(n order by n.at desc) from (
        select r.*, d.full_name as driver from public.loadq__driver_review_rows() r join public.drivers d on d.id = r.driver_id
         where r.stars <= 2 order by r.at desc limit 50) n), '[]'::json) end,
    'reviews', case when p_driver is null then null else coalesce((
      select json_agg(r order by r.at desc) from public.loadq__driver_review_rows() r where r.driver_id = p_driver), '[]'::json) end);
end $$;
