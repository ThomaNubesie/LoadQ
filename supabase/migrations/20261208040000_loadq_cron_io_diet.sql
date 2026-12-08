-- Disk IO diet (Thomas, 2026-12-08: "disk io budget is being consumed on loadq? can that slow app down?" → "do 1 and 2 and 3").
-- Applied by hand on 2026-12-08; this file records it.
--
-- 1. cron.job_run_details had 2.4 M rows since 2026-05-14 (2.0 GB) and net._http_response was 1.4 GB of
--    bloat around ~1 000 live rows. Deleted history older than 7 days (2 176 201 rows), then
--    VACUUM FULL on both. Database 3.5 GB → 163 MB.
--      delete from cron.job_run_details where start_time < now() - interval '7 days';
--      vacuum full cron.job_run_details;   vacuum full net._http_response;
--
-- 2. Nightly clean-up so the history never grows past 7 days again (job 78, 07:30 GMT).
select cron.schedule('cron-history-cleanup', '30 7 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '7 days'$$);

-- 3. The 7 raffle jobs ran every minute all day; the raffle runs 05:00–06:56 Toronto. They now run
--    08:00–14:59 GMT = 03:00–09:59 Toronto in winter (EST), 04:00–10:59 in summer (EDT).
--    If raffle times ever move outside that window, widen this. Rollback: schedule := '* * * * *'.
select cron.alter_job(45, schedule := '* 8-14 * * *');   -- loadq-raffle-finalize
select cron.alter_job(46, schedule := '* 8-14 * * *');   -- loadq-raffle-code-mms
select cron.alter_job(49, schedule := '* 8-14 * * *');   -- loadq-raffle-open
select cron.alter_job(50, schedule := '* 8-14 * * *');   -- loadq-raffle-card
select cron.alter_job(55, schedule := '* 8-14 * * *');   -- loadq-raffle-push-open
select cron.alter_job(56, schedule := '* 8-14 * * *');   -- loadq-raffle-push-reminder
select cron.alter_job(57, schedule := '* 8-14 * * *');   -- loadq-line-card
