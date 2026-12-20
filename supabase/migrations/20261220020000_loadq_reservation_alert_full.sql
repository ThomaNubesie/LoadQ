-- Reservation alert text to Thomas carries everything the client filled in (Thomas, 2026-12-20).
create or replace function public.loadq__reservation_alert_text(r public.loadq_ride_requests)
returns text language sql stable security definer set search_path to 'public' as $$
  select 'LoadQ — Nouvelle réservation / New reservation'
    || E'\nClient : ' || coalesce(p.full_name, '?') || coalesce(' · ' || p.phone, '') || coalesce(' · ' || nullif(p.email, ''), '')
    || E'\nType : ' || case r.kind when 'scheduled' then 'porte-à-porte planifié' when 'on_demand' then 'sur demande'
                              when 'route_pickup' then 'ramassage en route' else coalesce(r.kind, '?') end
    || coalesce(' · ' || case r.ride_type when 'share' then 'partagé' when 'whole' then 'voiture entière' else r.ride_type end, '')
    || ' · ' || coalesce(r.seats, 1) || ' place' || case when coalesce(r.seats, 1) > 1 then 's' else '' end
    || coalesce(E'\nDate : ' || (array['dim.','lun.','mar.','mer.','jeu.','ven.','sam.'])[extract(dow from r.scheduled_date)::int + 1]
                || ' ' || to_char(r.scheduled_date, 'YYYY-MM-DD'), '')
    || coalesce(E'\nHeure : ' || nullif(r.pickup_time::text, ''), '')
    || coalesce(E'\nPlage : ' || replace(r.time_block, '-', ' h–') || ' h', '')
    || E'\nDépart : ' || coalesce(r.origin_address, r.pickup_label, '?')
    || coalesce(E'\nPoint de ramassage : ' || nullif(r.pickup_label, r.origin_address), '')
    || E'\nArrivée : ' || coalesce(r.dest_address, r.dest_region, '?')
    || E'\nPrix : ' || coalesce(to_char(r.fare_cents / 100.0, 'FM999990.00') || ' $', '?')
    || coalesce(' (taxes ' || to_char(r.tax_cents / 100.0, 'FM999990.00') || ' $)', '')
    || E'\nPaiement : ' || coalesce(r.payment_method, '?') || ' · ' || coalesce(r.payment_status, 'unpaid')
    || coalesce(' · réf. ' || r.pay_ref, '')
    || coalesce(E'\nNote du client : ' || nullif(btrim(r.notes), ''), '')
    || E'\n- Concord Express Co Inc.'
  from (select 1) one left join public.passengers p on p.id = r.passenger_id
$$;
revoke all on function public.loadq__reservation_alert_text(public.loadq_ride_requests) from public, anon, authenticated;

create or replace function public.loadq_alert_admin_reservation()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_key text; v_admin text := '+16138622639';   -- Thomas
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name='edge_service_key';
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-send-sms',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body := jsonb_build_object('to', v_admin, 'body', public.loadq__reservation_alert_text(NEW)));
  return NEW;
exception when others then return NEW;
end $function$;
