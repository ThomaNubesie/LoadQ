-- UG raffle times (Thomas, 2026-12-01): "5 - 630. 631 to 655 drawing".
--   Registration 05:00–06:30 (closes 06:31:00, so the last tap is 06:30), hat sealed and
--   code texted at 06:31, draw with the code 06:31–06:55, line cards 06:56.
--   The draw no longer opens while registration is still open: on 12-01 the draw opened
--   06:02 with registration open to 07:00, so anyone registering after 06:02 took the
--   "late" path — a number in click order, no code.
--   Test mode OFF (it had been switched on 11-30 19:49; in test mode the raffle never
--   posts anyone to the line, so 12-01's line stayed empty).
--   Reminder 06:15 (15 min before close); admins may still register until 06:40.
update public.loadq_raffle_config set
  checkin_opens_local = '05:00', checkin_closes_local = '06:31', draw_opens_local = '06:31',
  draw_at_local = '06:55', line_cards_local = '06:56', reminder_local = '06:15',
  admin_checkin_until_local = '06:40', test_mode = false, updated_at = now()
 where zone_id = 'ottawa-universal-grocery';
insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
values (null, null, 'set_times', jsonb_build_object('zone','ottawa-universal-grocery','checkin','05:00-06:30','draw','06:31-06:55','test_mode',false,'by','Thomas via Claude'));
select cron.alter_job(46, command := $job$
do $$
declare
  r record; k text; media text; msg text;
  tz  constant text := 'America/Toronto';
  ref constant text := 'kzjptcpjpwlxfofzhyku';
begin
  if (now() at time zone tz)::time <  time '06:31'
  or (now() at time zone tz)::time >= time '06:32' then return; end if;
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
             '. Inscription au stationnement 05:00-06:30, tirage avec le code 06:31-06:55.'||
             ' / Morning raffle. Code of the day: '||r.code||
             '. Check in at the lot 05:00-06:30, draw with the code 06:31-06:55. - Concord Express Co Inc.';
    perform net.http_post(
      url     := 'https://'||ref||'.supabase.co/functions/v1/loadq-send-sms',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||k),
      body    := case when r.card_at is not null
                      then jsonb_build_object('to', r.phone, 'body', msg, 'media_url', media)
                      else jsonb_build_object('to', r.phone, 'body', msg) end);
  end loop;
end $$;$job$);
select json_build_object('cfg',(select json_build_object('opens',checkin_opens_local,'closes',checkin_closes_local,'draw_opens',draw_opens_local,'draw_at',draw_at_local,'cards',line_cards_local,'rem',reminder_local,'admin',admin_checkin_until_local,'test',test_mode) from loadq_raffle_config where zone_id='ottawa-universal-grocery'),'round_tomorrow',(select count(*) from loadq_raffle_round where zone_id='ottawa-universal-grocery' and service_date='2026-12-02'),'job46',(select position('06:31-06:55' in command)>0 from cron.job where jobid=46)) r;
