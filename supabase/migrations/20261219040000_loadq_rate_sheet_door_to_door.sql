-- « Notez votre voyage » sheet: completed door-to-door trips too (Thomas, 2026-12-19). Adds `kind`.
create or replace function public.loadq_my_unrated_seat_trips()
 returns json language sql stable security definer set search_path to 'public' as $function$
  select coalesce(json_agg(x order by x.departed_at desc), '[]'::json) from (
    select t.id, 'seat'::text as kind, t.departed_at, t.destination, t.reference,
           coalesce((select name from zones z where z.id = t.zone_id), t.zone_id) as origin,
           split_part(btrim(coalesce(d.full_name, '')), ' ', 1) as driver_first, d.full_name as driver_name, d.avatar_url as driver_photo
      from public.loadq_seat_trips t left join public.drivers d on d.id = t.driver_id
     where t.passenger_id = auth.uid() and auth.uid() is not null
       and t.driver_id is not null
       and coalesce(t.departed_at, t.paid_at) > now() - interval '14 days'
       and not exists (select 1 from public.loadq_reviews r where r.rater_id = auth.uid() and (r.trip_ref = t.id or r.trip_ref = t.seat_id))
    union all
    select r.id, 'scheduled', coalesce((r.scheduled_date + time '12:00') at time zone 'America/Toronto', r.completed_at), r.dest_region, null,
           nullif(btrim(split_part(r.origin_address, ',', 2)), ''),
           split_part(btrim(coalesce(d.full_name, '')), ' ', 1), d.full_name, d.avatar_url
      from public.loadq_ride_requests r left join public.drivers d on d.id = r.driver_id
     where r.passenger_id = auth.uid() and auth.uid() is not null
       and r.kind = 'scheduled' and r.status = 'completed' and r.driver_id is not null
       and coalesce(r.completed_at, r.scheduled_date::timestamptz) > now() - interval '14 days'
       and not exists (select 1 from public.loadq_reviews v where v.rater_id = auth.uid() and v.trip_ref = r.id)
     limit 10) x
$function$;

CREATE OR REPLACE FUNCTION public.loadq_submit_review(p_trip_ref uuid, p_trip_kind text, p_stars integer, p_tags text[] DEFAULT '{}'::text[], p_text text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); rr record; v_ratee uuid; v_rater_role text; v_ratee_role text;
begin
  if p_stars < 1 or p_stars > 5 then return jsonb_build_object('ok',false,'error','bad_stars'); end if;
  if p_trip_kind='scheduled' then
    select passenger_id, driver_id into rr from public.loadq_ride_requests where id=p_trip_ref;
  elsif p_trip_kind='feeder' then
    select r.passenger_id, run.driver_id into rr
      from public.loadq_pickup_requests r left join public.loadq_pickup_runs run on run.id=r.run_id where r.id=p_trip_ref;
  elsif p_trip_kind='board' then
    select passenger_id, driver_id into rr from public.trips where id=p_trip_ref;
  elsif p_trip_kind='seat' then
    select passenger_id, driver_id into rr from public.loadq_seat_trips where id=p_trip_ref;
    -- the rating sheet (2026-12-19) also lists door-to-door trips; app builds before that send kind 'seat' for them
    if rr.passenger_id is null and rr.driver_id is null then
      select passenger_id, driver_id into rr from public.loadq_ride_requests where id=p_trip_ref and kind='scheduled';
      if found then p_trip_kind := 'scheduled'; end if;
    end if;
  else return jsonb_build_object('ok',false,'error','bad_kind'); end if;
  if rr.passenger_id is null and rr.driver_id is null then return jsonb_build_object('ok',false,'error','trip_not_found'); end if;

  if me = rr.passenger_id then v_rater_role:='passenger'; v_ratee_role:='driver'; v_ratee:=rr.driver_id;
  elsif me = rr.driver_id then v_rater_role:='driver'; v_ratee_role:='passenger'; v_ratee:=rr.passenger_id;
  else return jsonb_build_object('ok',false,'error','not_your_trip'); end if;
  if v_ratee is null then return jsonb_build_object('ok',false,'error','no_counterparty'); end if;

  insert into public.loadq_reviews (trip_ref, trip_kind, rater_id, rater_role, ratee_id, ratee_role, stars, tags, review_text)
  values (p_trip_ref, p_trip_kind, me, v_rater_role, v_ratee, v_ratee_role, p_stars, coalesce(p_tags,'{}'), nullif(trim(coalesce(p_text,'')),''))
  on conflict (trip_ref, rater_id) do update set stars=excluded.stars, tags=excluded.tags, review_text=excluded.review_text, created_at=now();

  perform public._loadq_recompute_rating(v_ratee, v_ratee_role);
  return jsonb_build_object('ok',true);
end $function$;
