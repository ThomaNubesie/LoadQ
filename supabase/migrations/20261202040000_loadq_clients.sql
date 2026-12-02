-- Receipt clicks per customer + the principal admin's Clients list (Thomas, 2026-12-01:
-- "it should track clicks on the sms sent after full payment. on tablet visible to principal
-- admin only. only people registered on tablet.")
--   * The receipt (text + email, sent after payment at departure) links to
--     loadq.ca/get/passager?r=<reference>; loadq-install-hint calls loadq_receipt_click(ref),
--     which stamps that customer's seats (first click time + click count).
--   * loadq_lead_clients(): one line per person registered on the TABLET (channel 'point',
--     passengers only, no packages), grouped by phone; lead_admin_id only.
--   * "contactable_until" = last paid trip + 2 years (CASL implied consent from a purchase) —
--     information for promotions, not a send switch.

alter table public.loadq_seats add column if not exists receipt_clicks int not null default 0;
alter table public.loadq_seats add column if not exists receipt_clicked_at timestamptz;

create or replace function public.loadq_receipt_click(p_ref text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if p_ref is null or p_ref !~* '^LQ-[A-Z0-9]{3,16}$' then return 0; end if;
  update public.loadq_seats
     set receipt_clicks = receipt_clicks + 1, receipt_clicked_at = coalesce(receipt_clicked_at, now())
   where coalesce(group_ref, reference) = upper(p_ref) and status <> 'released';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.loadq_receipt_click(text) from public, anon, authenticated;
grant execute on function public.loadq_receipt_click(text) to service_role;

create or replace function public.loadq_lead_clients(p_q text default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_d text;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  v_d := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return json_build_object('ok', true, 'clients', coalesce((
    select json_agg(c order by c.last_trip desc nulls last) from (
      select k.person,
             (array_agg(s.passenger_name order by s.created_at desc))[1] as name,
             (array_agg(s.passenger_phone order by s.created_at desc) filter (where s.passenger_phone is not null))[1] as phone,
             (array_agg(s.passenger_email order by s.created_at desc) filter (where s.passenger_email is not null))[1] as email,
             min(s.created_at) as first_trip, max(s.created_at) as last_trip,
             count(distinct s.entry_id) as trips, count(*) as seats,
             count(*) filter (where s.status = 'paid') as paid_seats,
             coalesce(sum(s.fare_cents) filter (where s.status = 'paid'), 0) as paid_cents,
             (select string_agg(distinct coalesce(z.name, q.zone_id) || ' → ' || coalesce(q.destination_region, '?'), ' · ')
                from public.loadq_seats s2 join public.queue_entries q on q.id = s2.entry_id left join public.zones z on z.id = q.zone_id
               where s2.id = any(array_agg(s.id))) as routes,
             count(*) filter (where s.receipt_sent_at is not null) as receipts,
             coalesce(sum(s.receipt_clicks), 0) as clicks,
             min(s.receipt_clicked_at) as first_click,
             (max(s.paid_at) + interval '2 years')::date as contactable_until
        from public.loadq_seats s
        cross join lateral (select coalesce(nullif(right(regexp_replace(coalesce(s.passenger_phone,''), '\D', '', 'g'), 10), ''),
                                            'nom:' || lower(btrim(coalesce(s.passenger_name, '?')))) as person) k
       where s.channel = 'point' and coalesce(s.kind, 'passenger') = 'passenger' and s.status <> 'released'
       group by k.person
      having v_q is null or bool_or(s.passenger_name ilike '%'||v_q||'%' or s.passenger_email ilike '%'||v_q||'%'
             or (v_d is not null and length(v_d) >= 3 and regexp_replace(coalesce(s.passenger_phone,''),'\D','','g') like '%'||v_d||'%'))
    ) c), '[]'::json));
end $$;
revoke all on function public.loadq_lead_clients(text) from public, anon;
grant execute on function public.loadq_lead_clients(text) to authenticated;
