-- Clients' reviews and stars for each driver (Thomas, 2026-12-10: "i need to see the reviews clients write and star rating
-- given for each driver"). Reads loadq_reviews (client → driver) and the older driver_ratings (app trips).
-- Principal admin and admins.
--   loadq_driver_reviews(null)      → every driver: average, number of reviews, 1–5 star counts, last review
--   loadq_driver_reviews(driver_id) → that driver's reviews: date, client, stars, tags, comment, trip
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

-- One row per client review of a driver, whatever the source.
create or replace function public.loadq__driver_review_rows()
returns table (driver_id uuid, at timestamptz, stars int, tags text[], comment text, client text, trip text, route text)
language sql stable security definer set search_path to 'public' as $$
  select r.ratee_id, r.created_at, r.stars, r.tags, r.review_text,
         coalesce(p.full_name, t.passenger_name),
         coalesce(t.reference, r.trip_ref::text),
         case when t.zone_id is not null then coalesce((select name from zones where id = t.zone_id), t.zone_id) || ' → ' || coalesce(t.destination, '?') end
    from public.loadq_reviews r
    left join public.passengers p on p.id = r.rater_id
    left join public.loadq_seat_trips t on r.trip_kind = 'seat' and (t.id = r.trip_ref or t.seat_id = r.trip_ref)
   where r.ratee_role = 'driver' and r.rater_role = 'passenger'
  union all
  select dr.driver_id, dr.created_at, dr.stars::int, dr.tags, dr.note, p.full_name, dr.trip_id::text, null
    from public.driver_ratings dr left join public.passengers p on p.id = dr.passenger_id
$$;
revoke all on function public.loadq__driver_review_rows() from public, anon, authenticated;
revoke all on function public.loadq_driver_reviews(uuid) from public, anon;
grant execute on function public.loadq_driver_reviews(uuid) to authenticated;
