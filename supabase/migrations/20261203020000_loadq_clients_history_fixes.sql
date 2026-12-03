-- 2026-12-03 fixes (no message is sent by this migration).
-- (a) The 11:00 app invitation of 12-02 never went out: loadq_promo_app_1202_send() declared a
--     variable named "key" and its final UPDATE ... where key = ... was ambiguous → the whole
--     function errored and rolled back (queued texts included). Renamed; job unscheduled and
--     DISARMED — a new send time needs Thomas's OK.
-- (b) Clicks / installs on a receipt whose customer only exists in loadq_seat_trips (the 15
--     catch-up receipts) were dropped (only loadq_seats was stamped). Now stamped on both.
-- (c) Clients list includes the paid passengers kept in loadq_seat_trips (from before seats
--     survived the midnight purge), merged by phone. seat_trips now records the channel; the
--     46 older rows are all tablet cash seats.

-- (a)
update public.loadq_settings set value = 'false' where key = 'promo_app_1202_ok';
select cron.unschedule(jobid) from cron.job where jobname = 'loadq-promo-app-1202';
create or replace function public.loadq_promo_app_1202_send()
returns int language plpgsql security definer set search_path to 'public' as $$
declare v_svc text; v_ref text; v_ph text; v_body text; n int := 0;
  refs text[] := array['LQ-VGX4','LQ-3EKF','LQ-9QFN','LQ-QSAA','LQ-FJ2F','LQ-9B83','LQ-KZ4L','LQ-6RGJ','LQ-QYQ8','LQ-X3B4',
                       'LQ-E2TA','LQ-MXAR','LQ-G4CS','LQ-XL8U','LQ-78TT','LQ-R5GQ','LQ-CL46','LQ-WKGC','LQ-PWQJ','LQ-YXTY',
                       'LQ-LSHV','LQ-PS77','LQ-2HGP','LQ-SL2R','LQ-ZKV7','LQ-QHM2','LQ-7KWT','LQ-HN56','LQ-VJHJ','LQ-LM6Q'];
begin
  if lower(coalesce(public.loadq_setting('promo_app_1202_ok'), 'false')) <> 'true' then return 0; end if;
  update public.loadq_settings s set value = 'false' where s.key = 'promo_app_1202_ok';   -- one shot
  select decrypted_secret into v_svc from vault.decrypted_secrets where name = 'edge_service_key';
  foreach v_ref in array refs loop
    if exists (select 1 from public.loadq_sms_log l where l.kind = 'promo_app' and l.reference = v_ref) then continue; end if;
    select t.phone_digits into v_ph from public.loadq_seat_trips t where t.reference = v_ref and t.phone_digits is not null limit 1;
    v_body := public.loadq_promo_app_text(v_ref);
    if v_ph is null or v_body is null then continue; end if;
    perform net.http_post(
      url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_svc),
      body := jsonb_build_object('to', v_ph, 'kind', 'promo_app', 'reference', v_ref, 'body', v_body),
      timeout_milliseconds := 30000);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.loadq_promo_app_1202_send() from public, anon, authenticated;

-- (b)
alter table public.loadq_seat_trips add column if not exists receipt_clicks int not null default 0;
alter table public.loadq_seat_trips add column if not exists receipt_clicked_at timestamptz;
alter table public.loadq_seat_trips add column if not exists app_installed_at timestamptz;
alter table public.loadq_seat_trips add column if not exists channel text;
update public.loadq_seat_trips set channel = 'point' where channel is null;

create or replace function public.loadq_receipt_click(p_ref text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int; m int;
begin
  if p_ref is null or p_ref !~* '^LQ-[A-Z0-9]{3,16}$' then return 0; end if;
  update public.loadq_seats
     set receipt_clicks = receipt_clicks + 1, receipt_clicked_at = coalesce(receipt_clicked_at, now())
   where coalesce(group_ref, reference) = upper(p_ref) and status <> 'released';
  get diagnostics n = row_count;
  update public.loadq_seat_trips
     set receipt_clicks = receipt_clicks + 1, receipt_clicked_at = coalesce(receipt_clicked_at, now())
   where reference = upper(p_ref);
  get diagnostics m = row_count;
  return n + m;
end $$;

create or replace function public.loadq_receipt_installed(p_ref text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int; m int;
begin
  if p_ref is null or p_ref !~* '^LQ-[A-Z0-9]{3,16}$' then return 0; end if;
  update public.loadq_seats set app_installed_at = coalesce(app_installed_at, now())
   where coalesce(group_ref, reference) = upper(p_ref) and status <> 'released';
  get diagnostics n = row_count;
  update public.loadq_seat_trips set app_installed_at = coalesce(app_installed_at, now()) where reference = upper(p_ref);
  get diagnostics m = row_count;
  return n + m;
end $$;

-- seat_trips records the channel from now on
create or replace function public.loadq_seat_trip_record()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_digits text; q record;
begin
  if NEW.status <> 'paid' or OLD.status = 'paid' then return NEW; end if;
  if coalesce(NEW.kind, 'passenger') = 'parcel' then return NEW; end if;
  v_digits := nullif(right(regexp_replace(coalesce(NEW.passenger_phone, ''), '\D', '', 'g'), 10), '');
  if v_digits is not null and length(v_digits) <> 10 then v_digits := null; end if;
  select coalesce(NEW.zone_id, qe.zone_id) as zone_id, coalesce(NEW.destination, qe.destination_region) as destination_region,
         coalesce(NEW.driver_id, qe.driver_id) as driver_id
    into q from (select 1) one left join public.queue_entries qe on qe.id = NEW.entry_id;
  insert into public.loadq_seat_trips (seat_id, entry_id, driver_id, zone_id, destination, seat_no, passenger_name,
    phone_digits, passenger_email, passenger_id, fare_cents, method, reference, paid_at, channel)
  values (NEW.id, coalesce(NEW.entry_id, NEW.entry_ref), q.driver_id, q.zone_id, q.destination_region, NEW.seat_no, NEW.passenger_name,
    v_digits, NEW.passenger_email,
    (select p.id from public.passengers p where v_digits is not null
       and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = v_digits order by p.created_at limit 1),
    NEW.fare_cents, NEW.method, coalesce(NEW.group_ref, NEW.reference), coalesce(NEW.paid_at, now()), NEW.channel)
  on conflict (seat_id) do nothing;
  return NEW;
exception when others then return NEW;   -- never block a payment on bookkeeping
end $function$;

-- (c) Clients = tablet seats (live) + paid tablet trips whose seat is gone, merged by phone.
create or replace function public.loadq_lead_clients(p_q text default null)
returns json language plpgsql stable security definer set search_path to 'public' as $$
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
             min(a.at) as first_trip, max(a.at) as last_trip,
             count(distinct a.trip) as trips, count(*) as seats,
             count(*) filter (where a.paid) as paid_seats,
             coalesce(sum(a.fare_cents) filter (where a.paid), 0) as paid_cents,
             string_agg(distinct coalesce(z.name, a.zone_id) || ' → ' || coalesce(a.destination, '?'), ' · ') as routes,
             count(*) filter (where a.receipt) as receipts,
             coalesce(sum(a.clicks), 0) as clicks,
             min(a.clicked_at) as first_click,
             min(a.installed_at) as installed_at,
             (max(a.paid_at) + interval '2 years')::date as contactable_until
        from (
          select s.passenger_name name, s.passenger_phone phone, s.passenger_email email, s.created_at at,
                 coalesce(s.entry_ref::text, s.id::text) trip, s.status = 'paid' paid, s.fare_cents, s.zone_id, s.destination,
                 s.receipt_sent_at is not null receipt, s.receipt_clicks clicks, s.receipt_clicked_at clicked_at,
                 s.app_installed_at installed_at, s.paid_at
            from public.loadq_seats s
           where s.channel = 'point' and coalesce(s.kind, 'passenger') = 'passenger' and s.status <> 'released'
          union all
          select t.passenger_name, t.phone_digits, t.passenger_email, coalesce(t.paid_at, t.created_at),
                 coalesce(t.entry_id::text, t.reference), true, t.fare_cents, t.zone_id, t.destination,
                 exists (select 1 from public.loadq_sms_log l where l.kind = 'receipt' and l.ok and l.reference = t.reference),
                 t.receipt_clicks, t.receipt_clicked_at, t.app_installed_at, t.paid_at
            from public.loadq_seat_trips t
           where coalesce(t.channel, 'point') = 'point'
             and not exists (select 1 from public.loadq_seats s where s.id = t.seat_id)
        ) a
        left join public.zones z on z.id = a.zone_id
        cross join lateral (select coalesce(nullif(right(regexp_replace(coalesce(a.phone,''), '\D', '', 'g'), 10), ''),
                                            'nom:' || lower(btrim(coalesce(a.name, '?')))) as person) k
       group by k.person
      having v_q is null or bool_or(a.name ilike '%'||v_q||'%' or a.email ilike '%'||v_q||'%'
             or (v_d is not null and length(v_d) >= 3 and regexp_replace(coalesce(a.phone,''),'\D','','g') like '%'||v_d||'%'))
    ) c), '[]'::json));
end $$;
