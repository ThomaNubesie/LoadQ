-- 2026-12-24 (Thomas: « payé aucun reçu — i have lot of those? »): the Clients list counts a cash seat's registration
-- text as its receipt; only seats that truly got nothing stay red.
CREATE OR REPLACE FUNCTION public.loadq_lead_clients(p_q text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_d text;
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  v_d := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return json_build_object('ok', true, 'clients', coalesce((
    select json_agg(c order by c.last_trip desc nulls last) from (
      select k.person,
             (array_agg(a.name order by a.at desc))[1] as name,
             (array_agg(a.phone order by a.at desc) filter (where a.phone is not null))[1] as phone,
             (array_agg(a.email order by a.at desc) filter (where a.email is not null))[1] as email,
             min(a.at) filter (where a.trip is not null) as first_trip, max(a.at) as last_trip,
             count(distinct a.trip) as trips, count(*) filter (where a.trip is not null) as seats,
             count(*) filter (where a.paid) as paid_seats,
             coalesce(sum(a.fare_cents) filter (where a.paid), 0) as paid_cents,
             string_agg(distinct coalesce(z.name, a.zone_id) || ' → ' || coalesce(a.destination, '?'), ' · ') filter (where a.trip is not null) as routes,
             count(*) filter (where a.receipt) as receipts,
             coalesce(sum(a.clicks), 0) as clicks,
             min(a.clicked_at) as first_click,
             min(a.installed_at) as installed_at,
             (max(a.paid_at) + interval '2 years')::date as contactable_until,
             -- 2026-12-08 (Thomas: "on my clients list i need to know which driver transported the client")
             (array_agg(dr.full_name order by a.at desc) filter (where dr.full_name is not null))[1] as last_driver,
             (select json_agg(x order by x.at desc) from (
                select distinct on (a2.trip) a2.at, dr2.full_name as driver, coalesce(z2.name, a2.zone_id) as zone, a2.destination
                  from unnest(array_agg(row(a.at, a.trip, a.drv, a.zone_id, a.destination)::record)) as a2(at timestamptz, trip text, drv uuid, zone_id text, destination text)
                  left join public.drivers dr2 on dr2.id = a2.drv
                  left join public.zones z2 on z2.id = a2.zone_id
                 where a2.trip is not null
                 order by a2.trip, a2.at desc) x) as rides
        from (
          select s.passenger_name name, s.passenger_phone phone, s.passenger_email email, s.created_at at,
                 coalesce(s.entry_ref::text, s.id::text) trip, s.status = 'paid' paid, s.fare_cents, s.zone_id, s.destination,
                 (s.receipt_sent_at is not null
              -- 2026-12-24: a cash seat's registration text IS its receipt (« Ce message est votre reçu », 2026-12-18)
              or (coalesce(s.kind,'passenger') = 'passenger' and s.pay_intent = 'cash'
                  and exists (select 1 from public.loadq_sms_log l where l.ok and l.kind = 'interac_card'
                               and l.reference = coalesce(s.group_ref, s.reference)))) receipt, s.receipt_clicks clicks, s.receipt_clicked_at clicked_at,
                 s.app_installed_at installed_at, s.paid_at,
                 coalesce(s.driver_id, (select q.driver_id from public.queue_entries q where q.id = s.entry_id)) drv
            from public.loadq_seats s
           where s.channel = 'point' and s.status <> 'released'   -- passengers and parcel senders (2026-12-17)
          union all
          -- parcel recipients (2026-12-17): a client too; the money stays with the sender's line
          select s.recipient_name, s.recipient_phone, s.recipient_email, s.created_at,
                 coalesce(s.entry_ref::text, s.id::text), false, 0, s.zone_id, s.destination,
                 s.receipt_sent_at is not null, 0, null::timestamptz, null::timestamptz, null::timestamptz,   -- the recipient gets the parcel receipt too
                 coalesce(s.driver_id, (select q.driver_id from public.queue_entries q where q.id = s.entry_id))
            from public.loadq_seats s
           where s.kind = 'parcel' and s.status <> 'released' and nullif(btrim(coalesce(s.recipient_name, '')), '') is not null
          union all
          -- clients in the client database with no seat (added by hand, or whose seats were purged) (2026-12-17)
          select c.name, c.phone_digits, c.email, c.created_at, null, false, 0, null, null,
                 false, 0, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid
            from public.loadq_customers c
          union all
          select t.passenger_name, t.phone_digits, t.passenger_email, coalesce(t.paid_at, t.created_at),
                 coalesce(t.entry_id::text, t.reference), true, t.fare_cents, t.zone_id, t.destination,
                 exists (select 1 from public.loadq_sms_log l where l.kind = 'receipt' and l.ok and l.reference = t.reference),
                 t.receipt_clicks, t.receipt_clicked_at, t.app_installed_at, t.paid_at, t.driver_id
            from public.loadq_seat_trips t
           where coalesce(t.channel, 'point') = 'point'
             and not exists (select 1 from public.loadq_seats s where s.id = t.seat_id)
        ) a
        left join public.zones z on z.id = a.zone_id
        left join public.drivers dr on dr.id = a.drv
        cross join lateral (select coalesce(nullif(right(regexp_replace(coalesce(a.phone,''), '\D', '', 'g'), 10), ''),
                                            'nom:' || lower(btrim(coalesce(a.name, '?')))) as person) k
       group by k.person
      having v_q is null or bool_or(a.name ilike '%'||v_q||'%' or a.email ilike '%'||v_q||'%'
             or (v_d is not null and length(v_d) >= 3 and regexp_replace(coalesce(a.phone,''),'\D','','g') like '%'||v_d||'%'))
    ) c), '[]'::json));
end $function$;
