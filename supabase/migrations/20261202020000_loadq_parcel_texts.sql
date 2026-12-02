-- Package texts at departure (Thomas, 2026-12-01: "approved, at departure. yes include driver phone").
-- When the car departs (loadq_payouts.departed_at — the same signal as the departure receipt),
-- every package seat in it texts its SENDER and its RECIPIENT once, via loadq-send-sms
-- (kind parcel_sender / parcel_recipient, logged in loadq_sms_log). Approved wording:
--   sender:    Bonjour {s}, votre colis pour {r} est parti à {hh:mm} de {lot} vers {dest} avec {driver}
--              ({car} {colour}, plaque {plate}). Réf. {ref}. / Hello … — LOADQ · Concord Express Co Inc.
--   recipient: same, plus the driver's phone (approved).
-- Packages get no "trip receipt" ("Merci d'avoir voyagé" is wrong for a sender).

alter table public.loadq_seats add column if not exists parcel_sms_at timestamptz;

create or replace function public.loadq_parcel_texts_tick()
returns int language plpgsql security definer set search_path to 'public' as $$
declare r record; key text; n int := 0; car_fr text; car_en text; hhmm text; lot text; dest_fr text; dest_en text;
  drv_first text; drv_phone text; sfirst text; rfirst text; ref text; plate text;
begin
  select decrypted_secret into key from vault.decrypted_secrets where name = 'edge_service_key';
  if key is null then return 0; end if;
  for r in
    select s.*, p.departed_at, p.zone_id as p_zone, p.destination as p_dest, p.driver_name, p.plate as p_plate,
           q.driver_id, v.make, v.model, v.color, v.plate as v_plate, d.phone as d_phone, z.name as zone_name
      from loadq_seats s
      join loadq_payouts p on p.entry_id = s.entry_id
      join queue_entries q on q.id = s.entry_id
      left join vehicles v on v.id = q.vehicle_id
      left join drivers d on d.id = q.driver_id
      left join zones z on z.id = p.zone_id
     where s.kind = 'parcel' and s.status <> 'released' and s.parcel_sms_at is null
       and p.departed_at is not null and p.departed_at > now() - interval '6 hours'
     order by p.departed_at
     limit 40
  loop
    update loadq_seats set parcel_sms_at = now() where id = r.id;   -- once, even if a send fails
    hhmm := to_char(r.departed_at at time zone 'America/Toronto', 'HH24:MI');
    lot := coalesce(r.zone_name, r.p_zone);
    dest_fr := case r.p_dest when 'montreal' then 'Montréal' when 'ottawa' then 'Ottawa' when 'quebec' then 'Québec'
                             when 'gatineau' then 'Gatineau' else initcap(coalesce(r.p_dest, '')) end;
    dest_en := dest_fr;
    drv_first := split_part(btrim(coalesce(r.driver_name, '')), ' ', 1);
    drv_phone := (select case when length(x) = 10 then substr(x,1,3)||' '||substr(x,4,3)||' '||substr(x,7) end
                    from (select right(regexp_replace(coalesce(r.d_phone,''), '\D', '', 'g'), 10) x) y);
    plate := coalesce(nullif(r.p_plate, ''), r.v_plate, '—');
    car_fr := btrim(concat_ws(' ', initcap(coalesce(r.make,'')), r.model,
      case lower(coalesce(r.color,'')) when 'gray' then 'grise' when 'grey' then 'grise' when 'black' then 'noire'
        when 'white' then 'blanche' when 'silver' then 'argent' when 'red' then 'rouge' when 'blue' then 'bleue'
        when 'navy' then 'bleu marine' when 'beige' then 'beige' when 'brown' then 'brune' when 'green' then 'verte'
        when 'gold' then 'dorée' when 'orange' then 'orange' when 'yellow' then 'jaune' when 'burgundy' then 'bordeaux' else null end));
    car_en := btrim(concat_ws(' ', case lower(coalesce(r.color,'')) when 'gray' then 'grey' else nullif(lower(coalesce(r.color,'')), '') end,
      initcap(coalesce(r.make,'')), r.model));
    sfirst := split_part(btrim(coalesce(r.passenger_name, '')), ' ', 1);
    rfirst := split_part(btrim(coalesce(r.recipient_name, '')), ' ', 1);
    ref := coalesce(r.group_ref, r.reference);

    if nullif(regexp_replace(coalesce(r.passenger_phone,''), '\D', '', 'g'), '') is not null then
      perform net.http_post(
        url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||key),
        body := jsonb_build_object('to', r.passenger_phone, 'kind', 'parcel_sender', 'reference', ref, 'body',
          'Bonjour '||sfirst||', votre colis pour '||rfirst||' est parti à '||hhmm||' de '||lot||' vers '||dest_fr||' avec '||drv_first||
          ' ('||car_fr||', plaque '||plate||'). Réf. '||ref||'. / Hello '||sfirst||', your package for '||rfirst||' left '||lot||
          ' for '||dest_en||' at '||hhmm||' with '||drv_first||' ('||car_en||', plate '||plate||'). Ref. '||ref||'. — LOADQ · Concord Express Co Inc.'),
        timeout_milliseconds := 30000);
      n := n + 1;
    end if;
    if nullif(regexp_replace(coalesce(r.recipient_phone,''), '\D', '', 'g'), '') is not null then
      perform net.http_post(
        url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||key),
        body := jsonb_build_object('to', r.recipient_phone, 'kind', 'parcel_recipient', 'reference', ref, 'body',
          'Bonjour '||rfirst||', un colis de '||sfirst||' est en route vers '||dest_fr||' avec '||drv_first||
          ' ('||car_fr||', plaque '||plate||'), parti à '||hhmm||' de '||lot||'.'||
          coalesce(' Chauffeur : '||drv_phone||'.', '')||
          ' / Hello '||rfirst||', a package from '||sfirst||' is on its way to '||dest_en||' with '||drv_first||
          ' ('||car_en||', plate '||plate||'), left '||lot||' at '||hhmm||'.'||coalesce(' Driver: '||drv_phone||'.', '')||
          ' — LOADQ · Concord Express Co Inc.'),
        timeout_milliseconds := 30000);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.loadq_parcel_texts_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'loadq-parcel-texts';
select cron.schedule('loadq-parcel-texts', '* * * * *', $$select public.loadq_parcel_texts_tick()$$);

-- No "Merci d'avoir voyagé" receipt for a package: mark parcel seats as receipted.
create or replace function public.loadq_parcel_no_trip_receipt()
returns trigger language plpgsql as $$
begin
  if NEW.kind = 'parcel' and NEW.receipt_sent_at is null then NEW.receipt_sent_at := now(); end if;
  return NEW;
end $$;
drop trigger if exists loadq_parcel_no_trip_receipt_trg on public.loadq_seats;
create trigger loadq_parcel_no_trip_receipt_trg before insert or update of kind on public.loadq_seats
  for each row execute function public.loadq_parcel_no_trip_receipt();
