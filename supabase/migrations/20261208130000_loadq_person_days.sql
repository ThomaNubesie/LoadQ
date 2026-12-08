-- « Équipe »: one person's period broken down by day (Thomas, 2026-12-08: "i need to break it further down by day").
-- Principal admin only. Same counting rules as loadq_period_people.
--   staff  — per day: first / last action, hours, actions, departures recorded, cash taken, lots.
--   driver — per day (only days he worked): first arrival, lots, departures + times, average loading,
--            clients, paid, still owed.
create or replace function public.loadq_person_days(p_kind text, p_id uuid, p_from date, p_to date)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_from timestamptz; v_to timestamptz;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_kind not in ('staff', 'driver') then
    return json_build_object('ok', false, 'error', 'bad_request'); end if;
  v_from := p_from::timestamp at time zone 'America/Toronto';
  v_to := (p_to + 1)::timestamp at time zone 'America/Toronto';

  if p_kind = 'staff' then
    return json_build_object('ok', true, 'days', coalesce((
      select json_agg(x order by x.day desc) from (
        select g.*, coalesce((select sum(s.fare_cents) from loadq_seats s
                               where s.collected_by = p_id and s.method = 'cash' and s.status = 'paid' and not s.paid_to_driver
                                 and (s.paid_at at time zone 'America/Toronto')::date = g.day), 0) as cash_cents
          from (select (l.at at time zone 'America/Toronto')::date as day, min(l.at) as first_at, max(l.at) as last_at,
                       round(extract(epoch from max(l.at) - min(l.at)) / 3600.0, 1) as hours,
                       count(*) as actions, count(*) filter (where l.action in ('depart', 'parti')) as departures,
                       string_agg(distinct coalesce(z.name, l.zone_id), ', ') as lots
                  from loadq_list_log l left join zones z on z.id = l.zone_id
                 where l.actor_id = p_id and l.at >= v_from and l.at < v_to
                 group by (l.at at time zone 'America/Toronto')::date) g) x), '[]'::json));
  end if;

  return json_build_object('ok', true, 'days', coalesce((
    select json_agg(y order by y.day desc) from (
      select dd.day,
             (select min(v.arrived_at) from loadq_lot_visits v where v.driver_id = p_id
               and (v.arrived_at at time zone 'America/Toronto')::date = dd.day) as first_at,
             (select string_agg(distinct coalesce(z.name, h.zone_id), ', ') from loading_history h left join zones z on z.id = h.zone_id
               where h.driver_id = p_id and (h.ended_at at time zone 'America/Toronto')::date = dd.day) as lots,
             (select count(*) from loading_history h where h.driver_id = p_id and h.end_reason = 'departed'
               and (h.ended_at at time zone 'America/Toronto')::date = dd.day) as departures,
             (select string_agg(to_char(h.ended_at at time zone 'America/Toronto', 'HH24:MI'), ' · ' order by h.ended_at) from loading_history h
               where h.driver_id = p_id and h.end_reason = 'departed' and (h.ended_at at time zone 'America/Toronto')::date = dd.day) as departed_at,
             (select round(avg(extract(epoch from h.ended_at - h.load_start_at) / 60))::int from loading_history h
               where h.driver_id = p_id and h.end_reason = 'departed' and h.load_start_at is not null
                 and h.ended_at - h.load_start_at >= interval '2 minutes' and (h.ended_at at time zone 'America/Toronto')::date = dd.day) as avg_load_min,
             (select count(*) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status <> 'released'
               where p.driver_id = p_id and (p.departed_at at time zone 'America/Toronto')::date = dd.day) as clients,
             (select coalesce(sum(s.fare_cents), 0) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status = 'paid'
               where p.driver_id = p_id and (p.departed_at at time zone 'America/Toronto')::date = dd.day) as paid_cents,
             (select coalesce(sum(s.fare_cents), 0) from loadq_payouts p join loadq_seats s on s.entry_ref = coalesce(p.entry_ref, p.entry_id) and s.status = 'awaiting'
               where p.driver_id = p_id and (p.departed_at at time zone 'America/Toronto')::date = dd.day) as owing_cents
        from (select distinct (h.ended_at at time zone 'America/Toronto')::date as day from loading_history h
               where h.driver_id = p_id and h.ended_at >= v_from and h.ended_at < v_to
                 and (h.end_reason = 'departed' or h.load_start_at is not null)
              union
              select distinct (l.at at time zone 'America/Toronto')::date from loadq_list_log l
               where l.driver_id = p_id and l.at >= v_from and l.at < v_to) dd) y), '[]'::json));
end $$;
revoke all on function public.loadq_person_days(text, uuid, date, date) from public, anon;
grant execute on function public.loadq_person_days(text, uuid, date, date) to authenticated;
