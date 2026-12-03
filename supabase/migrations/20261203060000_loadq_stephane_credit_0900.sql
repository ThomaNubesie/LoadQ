-- Thomas 2026-12-03 01:00: "ok receipts, credit stephane at 9:00".
-- Refund/credit receipts ON. Stéphane Noumbissie (LQ-XQHK, 30 $ cash, Harold F's car of 12-02,
-- did not travel) is credited 30 $ at 09:00 (14:00 UTC), recorded as done by Thomas; his credit
-- receipt goes out at that moment. One-off job, removes itself.
update public.loadq_settings set value = 'true' where key = 'adjust_receipts_sms';
select cron.unschedule(jobid) from cron.job where jobname = 'loadq-credit-stephane-1203';
select cron.schedule('loadq-credit-stephane-1203', '0 14 3 12 *', $job$
  select set_config('request.jwt.claims', '{"sub":"329b4603-355c-4058-895c-37826ef147ca","role":"authenticated"}', true);
  select public.loadq_seat_adjust('13453fee-7f08-43ab-8355-dfc344ef3588', 'credit', null, 'N''a pas voyagé le 2 décembre');
  select cron.unschedule(jobid) from cron.job where jobname = 'loadq-credit-stephane-1203';
$job$);
