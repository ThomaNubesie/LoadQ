-- Receipt funnel (Thomas, 2026-12-03: "lets track how many are opened to track landing").
-- SMS/MMS opens cannot be measured (carriers send no read receipts), so the funnel is:
-- receipts sent -> sent as MMS (with the card) -> landings (taps on the receipt's app link,
-- loadq.ca/get/passager?r=…, unique per day) -> app installed after the tap. Lead only.
create or replace function public.loadq_receipt_funnel(p_days int default 14)
returns json language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_sheet_is_lead() then json_build_object('ok', false, 'error', 'lead_only')
  else json_build_object('ok', true, 'days', coalesce((
    select json_agg(x order by x.day desc) from (
      select d::date as day,
        (select count(*) from public.loadq_sms_log l where l.kind = 'receipt' and l.ok and (l.at at time zone 'America/Toronto')::date = d) as sent,
        (select count(*) from public.loadq_sms_log l where l.kind = 'receipt' and l.ok and l.mms and (l.at at time zone 'America/Toronto')::date = d) as mms,
        (select count(*) from public.loadq_sms_log l where l.kind in ('credit_receipt','refund_receipt') and l.ok and (l.at at time zone 'America/Toronto')::date = d) as adjust,
        coalesce((select sum(unique_visits) from public.loadq_link_daily k where k.day = d and k.link like 'passenger:recu%'), 0) as landings,
        coalesce((select sum(app_opens) from public.loadq_link_daily k where k.day = d), 0) as installs
      from generate_series((now() at time zone 'America/Toronto')::date - (greatest(1, least(coalesce(p_days, 14), 90)) - 1),
                           (now() at time zone 'America/Toronto')::date, interval '1 day') d) x
    where x.sent + x.adjust + x.landings + x.installs > 0), '[]'::json),
    'customers_landed', (select count(distinct reference) from (
        select reference from public.loadq_seat_trips where receipt_clicks > 0
        union select coalesce(group_ref, reference) from public.loadq_seats where receipt_clicks > 0) r),
    'customers_installed', (select count(distinct reference) from (
        select reference from public.loadq_seat_trips where app_installed_at is not null
        union select coalesce(group_ref, reference) from public.loadq_seats where app_installed_at is not null) r)) end
$$;
revoke all on function public.loadq_receipt_funnel(int) from public, anon;
grant execute on function public.loadq_receipt_funnel(int) to authenticated;
