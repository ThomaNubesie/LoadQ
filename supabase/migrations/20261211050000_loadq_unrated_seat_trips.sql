-- « Notez votre voyage » sheet on the passenger home (Thomas, 2026-12-11, option C): the caller's seat trips that left in
-- the last 14 days and that he has not rated, newest first. Rated with loadq_submit_review(id, 'seat', …) (+250 pts).
create or replace function public.loadq_my_unrated_seat_trips()
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(x order by x.departed_at desc), '[]'::json) from (
    select t.id, t.departed_at, t.destination, t.reference,
           coalesce((select name from zones z where z.id = t.zone_id), t.zone_id) as origin,
           split_part(btrim(coalesce(d.full_name, '')), ' ', 1) as driver_first, d.full_name as driver_name, d.avatar_url as driver_photo
      from public.loadq_seat_trips t left join public.drivers d on d.id = t.driver_id
     where t.passenger_id = auth.uid() and auth.uid() is not null
       and t.driver_id is not null
       and coalesce(t.departed_at, t.paid_at) > now() - interval '14 days'
       and not exists (select 1 from public.loadq_reviews r where r.rater_id = auth.uid() and (r.trip_ref = t.id or r.trip_ref = t.seat_id))
     limit 10) x
$$;
revoke all on function public.loadq_my_unrated_seat_trips() from public, anon;
grant execute on function public.loadq_my_unrated_seat_trips() to authenticated;
