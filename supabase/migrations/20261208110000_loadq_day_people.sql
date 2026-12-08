-- Who worked on a given day (Thomas, 2026-12-08: "i need a table of people who work on any given day as principal
-- admin" — "3 months"). Principal admin only. Any Toronto day in the last 3 months, all lots.
--   staff   — everyone who wrote the sheet that day: first / last action, number of actions, departures
--             recorded, seats sold, cash they took in their own hand.
--   drivers — every driver who worked that day: lot(s), first arrival at a lot, departures, clients carried,
--             paid / still owed, average loading time.
create or replace function public.loadq_day_people(p_day date default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_day date := coalesce(p_day, (now() at time zone 'America/Toronto')::date);
        v_from timestamptz; v_to timestamptz;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  if v_day < (now() at time zone 'America/Toronto')::date - interval '3 months' then
    return json_build_object('ok', false, 'error', 'too_old'); end if;
  v_from := v_day::timestamp at time zone 'America/Toronto';
  v_to := (v_day + 1)::timestamp at time zone 'America/Toronto';

  return json_build_object('ok', true, 'day', v_day,
    'staff', coalesce((
      select json_agg(x order by x.first_at) from (
        select l.actor_id as id, coalesce(max(l.actor_name), d.full_name) as name,
               min(l.at) as first_at, max(l.at) as last_at, count(*) as actions,
               count(*) filter (where l.action in ('depart', 'parti')) as departures,
               count(*) filter (where l.action = 'seat_sold') as seats_sold,
               string_agg(distinct coalesce(z.name, l.zone_id), ', ') as lots,
               coalesce((select sum(s.fare_cents) from loadq_seats s
                          where s.collected_by = l.actor_id and s.method = 'cash' and s.status = 'paid'
                            and not s.paid_to_driver and s.paid_at >= v_from and s.paid_at < v_to), 0) as cash_cents
          from loadq_list_log l
          left join drivers d on d.id = l.actor_id
          left join zones z on z.id = l.zone_id
         where l.at >= v_from and l.at < v_to and l.actor_id is not null
         group by l.actor_id, d.full_name) x), '[]'::json),
    'drivers', coalesce((
      select json_agg(y order by y.first_at nulls last) from (
        select dr.id, dr.full_name as name,
               least((select min(v.arrived_at) from loadq_lot_visits v where v.driver_id = dr.id and v.arrived_at >= v_from and v.arrived_at < v_to),
                     (select min(h.load_start_at) from loading_history h where h.driver_id = dr.id and h.ended_at >= v_from and h.ended_at < v_to)) as first_at,
               (select string_agg(distinct coalesce(z.name, h.zone_id), ', ') from loading_history h left join zones z on z.id = h.zone_id
                 where h.driver_id = dr.id and h.ended_at >= v_from and h.ended_at < v_to) as lots,
               (select count(*) from loading_history h where h.driver_id = dr.id and h.end_reason = 'departed'
                 and h.ended_at >= v_from and h.ended_at < v_to) as departures,
               (select string_agg(to_char(h.ended_at at time zone 'America/Toronto', 'HH24:MI'), ' · ' order by h.ended_at)
                  from loading_history h where h.driver_id = dr.id and h.end_reason = 'departed' and h.ended_at >= v_from and h.ended_at < v_to) as departed_at,
               (select round(avg(extract(epoch from h.ended_at - h.load_start_at) / 60))::int from loading_history h
                 where h.driver_id = dr.id and h.end_reason = 'departed' and h.load_start_at is not null
                   and h.ended_at - h.load_start_at >= interval '2 minutes' and h.ended_at >= v_from and h.ended_at < v_to) as avg_load_min,
               (select count(*) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status <> 'released'
                 where p.driver_id = dr.id and p.departed_at >= v_from and p.departed_at < v_to) as clients,
               (select coalesce(sum(s.fare_cents), 0) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status = 'paid'
                 where p.driver_id = dr.id and p.departed_at >= v_from and p.departed_at < v_to) as paid_cents,
               (select coalesce(sum(s.fare_cents), 0) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status = 'awaiting'
                 where p.driver_id = dr.id and p.departed_at >= v_from and p.departed_at < v_to) as owing_cents
          from drivers dr
         where exists (select 1 from loading_history h where h.driver_id = dr.id and h.ended_at >= v_from and h.ended_at < v_to)
            or exists (select 1 from loadq_lot_visits v where v.driver_id = dr.id and v.arrived_at >= v_from and v.arrived_at < v_to)) y), '[]'::json));
end $$;
revoke all on function public.loadq_day_people(date) from public, anon;
grant execute on function public.loadq_day_people(date) to authenticated;
