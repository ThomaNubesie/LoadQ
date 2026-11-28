-- ============================================================================
-- loadq-pickup-receipt: cap receipts per pickup — 2026-11-27 (function audit)
--
-- The edge function sent the receipt by SMS/email to whatever `to` the caller gave,
-- as often as asked, for any paid pickup: one paid pickup let anyone text any number
-- worldwide on our Twilio account. The function now limits SMS to +1 numbers and
-- checks the caller owns the pickup; this caps the count — 5 receipts per pickup,
-- claimed atomically before each send.
-- ============================================================================
alter table public.loadq_pickup_requests add column if not exists receipt_sends int not null default 0;

create or replace function public.loadq_pickup_receipt_claim(p_request uuid)
returns int language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  update public.loadq_pickup_requests
     set receipt_sends = receipt_sends + 1
   where id = p_request and receipt_sends < 5
  returning receipt_sends into n;
  return coalesce(n, 0);   -- 0 = limit reached (or no such pickup)
end $function$;

revoke all on function public.loadq_pickup_receipt_claim(uuid) from public, anon, authenticated;
grant execute on function public.loadq_pickup_receipt_claim(uuid) to service_role;
