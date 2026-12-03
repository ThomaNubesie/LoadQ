-- App invitation to the 30 (Thomas 2026-12-03: "ok 11:00"). Same approved text and list as 12-02
-- (that send failed on a code error and sent nothing). 11:00 Toronto = 16:00 UTC, Thu 2026-12-03.
-- One shot: the function switches itself off and skips anyone already logged as promo_app.
update public.loadq_settings set value = 'true' where key = 'promo_app_1202_ok';
select cron.unschedule(jobid) from cron.job where jobname = 'loadq-promo-app-1203';
select cron.schedule('loadq-promo-app-1203', '0 16 3 12 *', $job$
  select public.loadq_promo_app_1202_send();
  select cron.unschedule(jobid) from cron.job where jobname = 'loadq-promo-app-1203';
$job$);
