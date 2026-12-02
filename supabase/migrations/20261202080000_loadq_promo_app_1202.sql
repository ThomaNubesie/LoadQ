-- App invitation to the 30 paid passengers who already had a receipt (Thomas 2026-12-02:
-- "approved, send at 11 but the message should make mention of the trip - time, lieu, driver,
-- tell them for faster service and promotional rates and reviews, they should download the app").
-- Each text names THEIR trip and carries THEIR link (?r=<reference>) so clicks/installs land on
-- the Clients page. 11:00 Toronto = 16:00 UTC, 2026-12-02. Armed only when Thomas approves the
-- final wording (GSM-7 characters only, so each text is ~5 SMS segments, not ~11): loadq_settings 'promo_app_1202_ok' = 'true' (default false → the job does nothing).

insert into public.loadq_settings (key, value)
select 'promo_app_1202_ok', 'false'
where not exists (select 1 from public.loadq_settings where key = 'promo_app_1202_ok');

create or replace function public.loadq_promo_app_text(p_ref text, p_link_ref text default null)
returns text language sql stable security definer set search_path to 'public' as $$
  select
    'Bonjour, merci d''avoir voyagé avec LOADQ le ' ||
      case when extract(day from l.t)::int = 1 then '1er' else extract(day from l.t)::int::text end || ' ' ||
      (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from l.t)::int] ||
      ' à ' || to_char(l.t, 'HH24') || ' h ' || to_char(l.t, 'MI') ||
      ', de ' || coalesce(z.name, t.zone_id) || ' (' || initcap(split_part(t.zone_id, '-', 1)) || ') à ' || l.dest ||
      ' avec ' || l.drv || '. Téléchargez l''app LOADQ (choisissez "Passager") pour réserver plus vite, profiter de nos tarifs promotionnels et laisser un avis sur votre trajet : ' ||
      'https://loadq.ca/get/passager?r=' || coalesce(p_link_ref, t.reference) || E'\n' ||
    'Hello, thank you for travelling with LOADQ on ' ||
      to_char(l.t, 'FMMonth') || ' ' || extract(day from l.t)::int || ' at ' || to_char(l.t, 'FMHH12:MI ') || upper(to_char(l.t, 'am')) ||
      ', from ' || coalesce(z.name, t.zone_id) || ' (' || initcap(split_part(t.zone_id, '-', 1)) || ') to ' || l.dest ||
      ' with ' || l.drv || '. Download the LOADQ app (choose "Passenger") for faster booking, promotional rates and to review your trip: same link above.' || E'\n' ||
    '- Concord Express Co Inc. - Répondez STOP pour ne plus recevoir nos messages / Reply STOP to opt out.'
  from public.loadq_seat_trips t
  left join public.zones z on z.id = t.zone_id
  left join public.drivers d on d.id = t.driver_id
  cross join lateral (select (coalesce(t.departed_at, t.paid_at) at time zone 'America/Toronto') as t,
      case t.destination when 'montreal' then 'Montréal' when 'ottawa' then 'Ottawa' when 'quebec' then 'Québec'
                         when 'gatineau' then 'Gatineau' else initcap(coalesce(t.destination, '')) end as dest,
      -- ALL-CAPS words (e.g. NIMBESHAHO, FABIO TIEM) read as shouting: title-case only those
      (select string_agg(case when w = upper(w) and w ~ '[A-Z]{2,}' then initcap(w) else w end, ' ')
         from regexp_split_to_table(btrim(coalesce(d.full_name, '')), '\s+') w) as drv) l
  where t.reference = p_ref
  order by t.seat_no limit 1
$$;
revoke all on function public.loadq_promo_app_text(text, text) from public, anon, authenticated;

create or replace function public.loadq_promo_app_1202_send()
returns int language plpgsql security definer set search_path to 'public' as $$
declare key text; ref text; ph text; body text; n int := 0;
  refs text[] := array['LQ-VGX4','LQ-3EKF','LQ-9QFN','LQ-QSAA','LQ-FJ2F','LQ-9B83','LQ-KZ4L','LQ-6RGJ','LQ-QYQ8','LQ-X3B4',
                       'LQ-E2TA','LQ-MXAR','LQ-G4CS','LQ-XL8U','LQ-78TT','LQ-R5GQ','LQ-CL46','LQ-WKGC','LQ-PWQJ','LQ-YXTY',
                       'LQ-LSHV','LQ-PS77','LQ-2HGP','LQ-SL2R','LQ-ZKV7','LQ-QHM2','LQ-7KWT','LQ-HN56','LQ-VJHJ','LQ-LM6Q'];
begin
  if lower(coalesce(public.loadq_setting('promo_app_1202_ok'), 'false')) <> 'true' then return 0; end if;
  select decrypted_secret into key from vault.decrypted_secrets where name = 'edge_service_key';
  foreach ref in array refs loop
    -- never twice
    if exists (select 1 from public.loadq_sms_log where kind = 'promo_app' and reference = ref) then continue; end if;
    select phone_digits into ph from public.loadq_seat_trips where reference = ref and phone_digits is not null limit 1;
    body := public.loadq_promo_app_text(ref);
    if ph is null or body is null then continue; end if;
    perform net.http_post(
      url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||key),
      body := jsonb_build_object('to', ph, 'kind', 'promo_app', 'reference', ref, 'body', body),
      timeout_milliseconds := 30000);
    n := n + 1;
  end loop;
  update public.loadq_settings set value = 'false' where key = 'promo_app_1202_ok';   -- one shot
  return n;
end $$;
revoke all on function public.loadq_promo_app_1202_send() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'loadq-promo-app-1202';
select cron.schedule('loadq-promo-app-1202', '0 16 2 12 *', $job$
  select public.loadq_promo_app_1202_send();
  select cron.unschedule(jobid) from cron.job where jobname = 'loadq-promo-app-1202';
$job$);
