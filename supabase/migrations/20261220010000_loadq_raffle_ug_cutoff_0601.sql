-- UG raffle: registration cut-off 06:09 -> 06:01 (Thomas, 2026-12-20). Draw stays 06:10-06:55.
update public.loadq_raffle_config set checkin_closes_local = '06:02:00', updated_at = now() where zone_id = 'ottawa-universal-grocery';
select cron.alter_job(46, command := $cmd$
do $$
declare
  r record; k text; media text; msg text;
  tz  constant text := 'America/Toronto';
  ref constant text := 'kzjptcpjpwlxfofzhyku';
begin
  if (now() at time zone tz)::time <  time '06:10'
  or (now() at time zone tz)::time >= time '06:11' then return; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'edge_service_key';

  for r in
    select rd.id, rd.code, rd.card_at, rc.phone
      from public.loadq_raffle_round rd
      join public.loadq_raffle_config c on c.zone_id = rd.zone_id and c.enabled
      join public.loadq_raffle_code_recipients rc on rc.zone_id = rd.zone_id
     where rd.service_date = (now() at time zone tz)::date and rd.code is not null
  loop
    media := 'https://'||ref||'.supabase.co/storage/v1/object/public/marketing/loadq/raffle-'||r.id||'.png';
    msg   := 'LoadQ - Tirage du matin. Code du jour : '||r.code||
             '. Inscription au stationnement 05:00-06:01, tirage avec le code 06:10-06:55.'||
             ' / Morning raffle. Code of the day: '||r.code||
             '. Check in at the lot 05:00-06:01, draw with the code 06:10-06:55. - Concord Express Co Inc.';
    perform net.http_post(
      url     := 'https://'||ref||'.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||k),
      body    := case when r.card_at is not null
                      then jsonb_build_object('to', r.phone, 'body', msg, 'media_url', media)
                      else jsonb_build_object('to', r.phone, 'body', msg) end);
  end loop;
end $$;$cmd$);
