-- « Équipe »: which weekdays each person works (Thomas, 2026-12-08: "i need to use it to know who works frequently
-- on certain days of the week"). Adds dow = [Mon..Sun] day counts to loadq_period_people.
CREATE OR REPLACE FUNCTION public.loadq_period_people(p_from date, p_to date)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_from timestamptz; v_to timestamptz;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  if p_from is null or p_to is null or p_to < p_from then return json_build_object('ok', false, 'error', 'bad_period'); end if;
  v_from := p_from::timestamp at time zone 'America/Toronto';
  v_to := (p_to + 1)::timestamp at time zone 'America/Toronto';

  return json_build_object('ok', true, 'from', p_from, 'to', p_to,
    'staff', coalesce((
      select json_agg(x order by x.days desc, x.name) from (
        select a.actor_id as id, max(a.name) as name, count(*) as days,
               round(sum(extract(epoch from a.last_at - a.first_at)) / 3600.0, 1) as hours,
               sum(a.actions) as actions, sum(a.departures) as departures,
               min(a.d) as first_day, max(a.d) as last_day,
               array[count(*) filter (where extract(isodow from a.d) = 1), count(*) filter (where extract(isodow from a.d) = 2),
                     count(*) filter (where extract(isodow from a.d) = 3), count(*) filter (where extract(isodow from a.d) = 4),
                     count(*) filter (where extract(isodow from a.d) = 5), count(*) filter (where extract(isodow from a.d) = 6),
                     count(*) filter (where extract(isodow from a.d) = 7)] as dow,
               coalesce((select sum(s.fare_cents) from loadq_seats s
                          where s.collected_by = a.actor_id and s.method = 'cash' and s.status = 'paid'
                            and not s.paid_to_driver and s.paid_at >= v_from and s.paid_at < v_to), 0) as cash_cents
          from (select l.actor_id, coalesce(max(l.actor_name), max(d.full_name)) as name,
                       (l.at at time zone 'America/Toronto')::date as d, min(l.at) as first_at, max(l.at) as last_at,
                       count(*) as actions, count(*) filter (where l.action in ('depart', 'parti')) as departures
                  from loadq_list_log l left join drivers d on d.id = l.actor_id
                 where l.at >= v_from and l.at < v_to and l.actor_id is not null
                 group by l.actor_id, (l.at at time zone 'America/Toronto')::date) a
         group by a.actor_id) x), '[]'::json),
    'drivers', coalesce((
      select json_agg(y order by y.departure_days desc, y.departures desc, y.name) from (
        select dr.id, dr.full_name as name,
               cardinality(w.ds) as days,
               array(select (select count(*) from unnest(w.ds) x where extract(isodow from x) = k) from generate_series(1, 7) k) as dow,
               (select count(*) from loading_history h where h.driver_id = dr.id and h.end_reason = 'departed'
                 and h.ended_at >= v_from and h.ended_at < v_to) as departures,
               (select count(distinct (h.ended_at at time zone 'America/Toronto')::date) from loading_history h
                 where h.driver_id = dr.id and h.end_reason = 'departed' and h.ended_at >= v_from and h.ended_at < v_to) as departure_days,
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
          cross join lateral (select coalesce(array_agg(distinct dd), '{}') as ds from (
                  select (h.ended_at at time zone 'America/Toronto')::date dd from loading_history h
                   where h.driver_id = dr.id and h.ended_at >= v_from and h.ended_at < v_to
                     and (h.end_reason = 'departed' or h.load_start_at is not null)   -- not a whole day parked on a line
                  union
                  select (l.at at time zone 'America/Toronto')::date from loadq_list_log l
                   where l.driver_id = dr.id and l.at >= v_from and l.at < v_to) u) w
         where exists (select 1 from loading_history h where h.driver_id = dr.id and h.ended_at >= v_from and h.ended_at < v_to
                         and (h.end_reason = 'departed' or h.load_start_at is not null))
            or exists (select 1 from loadq_list_log l where l.driver_id = dr.id and l.at >= v_from and l.at < v_to)) y), '[]'::json));
end $function$;
