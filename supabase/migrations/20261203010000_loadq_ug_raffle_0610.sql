-- UG raffle (Thomas, 2026-12-03 00:17): "move raffle code delivery and entry time to 6:10 am".
--   Registration 05:00–06:09 (closes 06:10:00 — it must close when the code goes out, or late
--   registrants get click-order numbers without the code, as on 12-01), code text + draw with the
--   code 06:10–06:55, line cards 06:56. Reminder moved 06:15 → 05:55 (15 min before close);
--   admins may register until 06:20 (10 min after close, as before).
update public.loadq_raffle_config set
  checkin_closes_local = '06:10', draw_opens_local = '06:10', draw_at_local = '06:55', line_cards_local = '06:56',
  reminder_local = '05:55', admin_checkin_until_local = '06:20', updated_at = now()
 where zone_id = 'ottawa-universal-grocery';
insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
values (null, null, 'set_times', jsonb_build_object('zone','ottawa-universal-grocery','checkin','05:00-06:09','draw','06:10-06:55','by','Thomas via Claude'));
select cron.alter_job(46, command := $job$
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
             '. Inscription au stationnement 05:00-06:09, tirage avec le code 06:10-06:55.'||
             ' / Morning raffle. Code of the day: '||r.code||
             '. Check in at the lot 05:00-06:09, draw with the code 06:10-06:55. - Concord Express Co Inc.';
    perform net.http_post(
      url     := 'https://'||ref||'.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||k),
      body    := case when r.card_at is not null
                      then jsonb_build_object('to', r.phone, 'body', msg, 'media_url', media)
                      else jsonb_build_object('to', r.phone, 'body', msg) end);
  end loop;
end $$;$job$);
select json_build_object('cfg',(select json_build_object('closes',checkin_closes_local,'draw_opens',draw_opens_local,'draw_at',draw_at_local,'cards',line_cards_local,'rem',reminder_local,'admin',admin_checkin_until_local,'test',test_mode) from loadq_raffle_config where zone_id='ottawa-universal-grocery'),'job46',(select position('06:10-06:55' in command)>0 and position('time ''06:10''' in command)>0 from cron.job where jobid=46)) r;
