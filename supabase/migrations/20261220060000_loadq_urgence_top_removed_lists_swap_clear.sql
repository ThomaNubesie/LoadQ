-- 2026-12-20 (Thomas):
--  * "U1 should be at the top of the list" — urgence cars first on the tablet sheet (then the loading car, then 1, 2…).
--  * "when someone is marked parti, supprimer or absent it should be filled in the respective table below and removed
--     from the live list" — loadq_list_removed_today: today's partis / absents / supprimés for a line, from the list log,
--     leaving out anyone who is back on the line. Readable by any signed-in driver (the line itself is).
--  * "remove all the exchanges today, keep current positions" — the ⇄ badges are hidden from a time on, per line
--     (loadq_swap_badge_clear); the swaps themselves and the history are untouched.

CREATE OR REPLACE FUNCTION public.loadq_sheet(p_zone text, p_dest text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x order by pos), '[]'::jsonb) from (
    select (case when qe.position <= 0 and qe.urgence_id is not null then qe.position - 200000   -- 2026-12-20 (Thomas): U1, U2 on top
                 when qe.status = 'loading' then -100000 else qe.position end) as pos,   -- then the loading car, then 1, 2…
      jsonb_build_object(
        'entry_id', qe.id, 'position', qe.position, 'status', qe.status,
        'driver_id', d.id, 'name', d.full_name,
        'verified', coalesce(d.verified,false), 'subscription', d.subscription_status,
        'vehicle_id', v.id, 'make', v.make, 'model', v.model, 'color', v.color,
        'seats', v.seats, 'plate', v.plate,
        -- what the app calls capacity: passenger seats, driver excluded
        'capacity', greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - 1, 0),
        'urgence', qe.urgence_id is not null,
        'urgence_hold', coalesce(qe.urgence_hold, false), 'urgence_start_at', qe.urgence_start_at,
        'loading_pinned', coalesce(qe.loading_pinned, false),
        'car', case when v.id is null then null else concat_ws(' ', v.make, v.model) end,
        'placeholder_plate', coalesce(v.plate,'') like '%-TEMP' or coalesce(v.plate,'') = 'HHHHH',
        'seats_boarded', coalesce(qe.seats_boarded,0),
        'seats_locked', coalesce(qe.seats_locked,0),
        'seat_states', public.loadq_seat_map(qe.seat_states, qe.seats_boarded,
                                             qe.seats_locked, greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)),
        -- Confirmed claims in confirmation order — the same order the app maps
        -- them onto locked seats — so the tablet can name who reserved.
        'reserved_by', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'claim_id', sc.id, 'passenger_id', p.id, 'name', p.full_name,
                   'phone', p.phone, 'confirmed_at', sc.confirmed_at)
                 order by sc.confirmed_at)
          from public.seat_claims sc
          left join public.passengers p on p.id = sc.passenger_id
          where sc.queue_entry_id = qe.id and sc.status = 'confirmed'), '[]'::jsonb),
        'claims_pending', (
          select count(*) from public.seat_claims sc
          where sc.queue_entry_id = qe.id and sc.status = 'pending'),
        'load_start_at', qe.load_start_at, 'load_deadline', qe.load_deadline,
        'joined_at', qe.joined_at,
        'paused_at', qe.paused_at, 'pause_until', qe.pause_until, 'pause_reason', qe.pause_reason,
        'pause_label_fr', (select r.label_fr from public.loadq_pause_reason r where r.code = qe.pause_reason),
        'paused_by_name', (select w.full_name from public.drivers w where w.id = qe.paused_by),
        'overdue', qe.pause_until is not null and qe.pause_until < now(),
        'added_by', qe.added_by,
        'added_by_name', (select w.full_name from public.drivers w where w.id = qe.added_by),
        'self_joined', qe.added_by is null,
        'return_zone', (select z.zone_id from public.loadq_return_zone z where z.driver_id = d.id)
      ) as x
    from public.queue_entries qe
    join public.drivers d on d.id = qe.driver_id
    left join public.vehicles v on v.id = qe.vehicle_id
    where qe.zone_id = p_zone
      and coalesce(qe.destination_region,'') = coalesce(p_dest,'')
      and qe.status <> 'ended'
  ) s;
$function$;

create table if not exists public.loadq_swap_badge_clear (
  zone_id text not null, destination text not null, cleared_at timestamptz not null default now(), cleared_by uuid,
  primary key (zone_id, destination));
alter table public.loadq_swap_badge_clear enable row level security;
revoke all on public.loadq_swap_badge_clear from anon, authenticated;

CREATE OR REPLACE FUNCTION public.loadq_swaps_today(p_zone text, p_dest text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('driver_id', x.me, 'other_id', x.other, 'other_name', x.other_name, 'at', x.at)), '[]'::json)
  from (
    select distinct on (me) me, other, other_name, at from (
      select driver_id me, other_driver_id other, other_driver_name other_name, at from loadq_list_log l
       where l.action = 'swap' and l.undone_at is null and l.zone_id = p_zone and l.destination = p_dest
         and l.at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')
         and l.at > coalesce((select c.cleared_at from loadq_swap_badge_clear c where c.zone_id = p_zone and c.destination = p_dest), '-infinity'::timestamptz)
      union all
      select other_driver_id, driver_id, driver_name, at from loadq_list_log l
       where l.action = 'swap' and l.undone_at is null and l.zone_id = p_zone and l.destination = p_dest
         and l.at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')
         and l.at > coalesce((select c.cleared_at from loadq_swap_badge_clear c where c.zone_id = p_zone and c.destination = p_dest), '-infinity'::timestamptz)
    ) s where me is not null and other is not null
    order by me, at desc) x
$function$;

create or replace function public.loadq_list_removed_today(p_zone text, p_dest text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
    select distinct on (l.driver_id, k.kind)
           k.kind, l.driver_id, l.driver_name, l.from_pos, l.actor_name, l.at, l.note
      from loadq_list_log l
      cross join lateral (select case when l.action in ('parti','depart') then 'parti'
                                      when l.action in ('absent','absent_1400') then 'absent'
                                      when l.action = 'delete' then 'supprime' end as kind) k
     where l.zone_id = p_zone and l.destination is not distinct from p_dest
       and l.action in ('parti','depart','absent','absent_1400','delete') and l.undone_at is null
       and l.at >= (date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto')
       and auth.uid() is not null
       -- on the live line right now (reinserted, rejoined): not in the removed lists
       and not exists (select 1 from queue_entries q where q.driver_id = l.driver_id and q.zone_id = p_zone
                         and q.destination_region is not distinct from p_dest and q.status <> 'ended')
     order by l.driver_id, k.kind, l.at desc) x
$$;
revoke all on function public.loadq_list_removed_today(text, text) from public, anon;
grant execute on function public.loadq_list_removed_today(text, text) to authenticated;
