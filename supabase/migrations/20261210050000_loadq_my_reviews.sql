-- « Mes avis » — a driver sees his own reviews in the app (Thomas, 2026-12-10: "yes add mes avis for drivers").
-- Average, 1–5 counts, each review's date, stars, tags, comment and route — never the client's name.
create or replace function public.loadq_my_reviews()
returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object('ok', true,
    'reviews', coalesce((select count(*) from public.loadq__driver_review_rows() r where r.driver_id = auth.uid()), 0),
    'avg_stars', (select round(avg(r.stars)::numeric, 2) from public.loadq__driver_review_rows() r where r.driver_id = auth.uid()),
    'by_star', (select array[count(*) filter (where stars = 1), count(*) filter (where stars = 2), count(*) filter (where stars = 3),
                             count(*) filter (where stars = 4), count(*) filter (where stars = 5)]
                  from public.loadq__driver_review_rows() r where r.driver_id = auth.uid()),
    'list', coalesce((select json_agg(json_build_object('at', r.at, 'stars', r.stars, 'tags', r.tags, 'comment', r.comment, 'route', r.route)
                                     order by r.at desc)
                        from (select * from public.loadq__driver_review_rows() x where x.driver_id = auth.uid() order by x.at desc limit 30) r), '[]'::json))
$$;
revoke all on function public.loadq_my_reviews() from public, anon;
grant execute on function public.loadq_my_reviews() to authenticated;
