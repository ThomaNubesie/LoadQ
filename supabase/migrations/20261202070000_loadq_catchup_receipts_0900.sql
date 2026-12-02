-- One-off (Thomas 2026-12-02: "receipts 3 at 9:00"): the 15 paid passengers of Nov 29–30 who never
-- got a receipt (departure not recorded). 09:00 Toronto = 14:00 UTC on 2026-12-02; the job
-- unschedules itself after running. The 6 paid before receipt logging began (Nov 29 < 13:34) are
-- NOT included (they may already have one) — pending Thomas.
select cron.unschedule(jobid) from cron.job where jobname = 'loadq-catchup-receipts-1202';
select cron.schedule('loadq-catchup-receipts-1202', '0 14 2 12 *', $job$
  select net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-passenger-receipt',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
               (select decrypted_secret from vault.decrypted_secrets where name = 'edge_service_key')),
    body := jsonb_build_object('trip_refs', jsonb_build_array('LQ-4KLE','LQ-ZLCR','LQ-CYA2','LQ-WD3P','LQ-XN65','LQ-VHL4','LQ-8V3A','LQ-QVDX','LQ-3X7Z',
                                                   'LQ-K2BY','LQ-KYZ7','LQ-UCYY','LQ-CQL9','LQ-9RSY','LQ-URAA')),
    timeout_milliseconds := 60000);
  select cron.unschedule(jobid) from cron.job where jobname = 'loadq-catchup-receipts-1202';
$job$);
