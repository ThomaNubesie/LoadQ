-- Points announcement MMS (Thomas, 2026-12-05: "ok, send at 11:00, skip the 2 unreachable").
-- To every tablet client with a phone: the approved text (their own number of past trips and their
-- own receipt link) + the "Les points LOADQ sont arrivés" image. Once per number; skips numbers in
-- loadq_sms_exclusions (the 2 unreachable on 12-03 — numbers kept in the table, not in code).
-- 11:00 Toronto = 16:00 UTC, Sat 2026-12-05; one-shot, the job removes itself.

create table if not exists public.loadq_sms_exclusions (
  phone_digits text primary key, reason text, created_at timestamptz not null default now()
);
alter table public.loadq_sms_exclusions enable row level security;

insert into public.loadq_settings (key, value)
select 'points_launch_ok', 'true' where not exists (select 1 from public.loadq_settings where key = 'points_launch_ok');

create or replace function public.loadq_points_launch_text(p_digits text, p_ref text)
returns text language sql stable security definer set search_path to 'public' as $$
  with n as (select count(distinct reference)::int as trips from public.loadq_seat_trips where phone_digits = p_digits)
  select
    'Bonjour, les points LOADQ sont arrivés ! Téléchargez l''app LOADQ avec votre lien et recevez 3 000 points' ||
    case when n.trips > 0 then ', plus 500 points pour ' || case when n.trips = 1 then 'votre voyage déjà fait avec nous (500 points de plus)'
         else 'chacun de vos ' || n.trips || ' voyages déjà faits avec nous (' || replace(to_char(n.trips * 500, 'FM999G999'), ',', ' ') || ' points de plus)' end
    else '' end ||
    '. Ensuite : 500 points par voyage, 250 par avis, et 3 000 pour vous et pour chaque ami que vous invitez. Votre lien (choisissez « Passager ») : ' ||
    'https://loadq.ca/get/passager?r=' || p_ref || E'\n\n' ||
    'Hello, LOADQ points are here! Download the LOADQ app with your link and get 3,000 points' ||
    case when n.trips > 0 then ', plus 500 points for ' || case when n.trips = 1 then 'your past trip with us (500 more points)'
         else 'each of your ' || n.trips || ' past trips with us (' || to_char(n.trips * 500, 'FM999,999') || ' more points)' end
    else '' end ||
    '. Then: 500 points per trip, 250 per review, and 3,000 for you and for each friend you invite. Your link (choose "Passenger"): same link above.' || E'\n' ||
    '- Concord Express Co Inc. - Répondez STOP pour ne plus recevoir nos messages / Reply STOP to opt out.'
  from n
$$;
revoke all on function public.loadq_points_launch_text(text, text) from public, anon, authenticated;

create or replace function public.loadq_points_launch_send(p_media text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare v_key text; r record; n int := 0;
begin
  if lower(coalesce(public.loadq_setting('points_launch_ok'), 'false')) <> 'true' then return 0; end if;
  update public.loadq_settings s set value = 'false' where s.key = 'points_launch_ok';   -- one shot
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  for r in
    with people as (
      select phone_digits d, reference ref, coalesce(paid_at, created_at) at from public.loadq_seat_trips where phone_digits is not null
      union all
      select public.loadq__digits(passenger_phone), coalesce(group_ref, reference), created_at from public.loadq_seats
       where channel = 'point' and coalesce(kind, 'passenger') = 'passenger' and status <> 'released')
    select distinct on (d) d, ref from people
     where d is not null and length(d) = 10
       and not exists (select 1 from public.loadq_sms_exclusions x where x.phone_digits = people.d)
       and not exists (select 1 from public.loadq_sms_log l where l.kind = 'promo_points' and l.to_digits = people.d)
     order by d, at desc
  loop
    perform net.http_post(
      url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
      body := jsonb_build_object('to', r.d, 'kind', 'promo_points', 'reference', r.ref, 'media_url', p_media,
                                 'body', public.loadq_points_launch_text(r.d, r.ref)),
      timeout_milliseconds := 60000);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.loadq_points_launch_send(text) from public, anon, authenticated;
