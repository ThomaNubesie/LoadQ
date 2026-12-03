-- Credit / refund receipts as MMS with the image card (Thomas, 2026-12-03). loadq-send-sms checks
-- the image renders and falls back to the text alone.
create or replace function public.loadq__send_adjust_receipt(p_ledger uuid)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare l public.loadq_customer_ledger; v_key text; v_body text;
begin
  select * into l from public.loadq_customer_ledger where id = p_ledger;
  if l.id is null or l.phone_digits is null or l.receipt_sent_at is not null then return false; end if;
  if lower(coalesce(public.loadq_setting('adjust_receipts_sms'), 'false')) <> 'true' then return false; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  v_body := public.loadq_adjust_receipt_text(p_ledger);
  if v_key is null or v_body is null then return false; end if;
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body := jsonb_build_object('to', l.phone_digits, 'kind', l.kind || '_receipt', 'reference', l.receipt_ref, 'body', v_body,
      'media_url', 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-receipt-card?ledger=' || l.id),
    timeout_milliseconds := 60000);
  update public.loadq_customer_ledger set receipt_sent_at = now() where id = p_ledger;
  return true;
end $$;
revoke all on function public.loadq__send_adjust_receipt(uuid) from public, anon, authenticated;
