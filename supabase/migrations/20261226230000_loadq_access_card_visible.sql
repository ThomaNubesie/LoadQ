-- 2026-12-26 09:05 (Thomas: "hide the mon accès card too"): the Profile card « Mon accès » shows only when
-- access_card_visible = 'true' (set when Thomas says to display). The start-up gate for a suspended driver is not affected.
insert into public.loadq_settings (key, value) values ('access_card_visible', 'false')
on conflict (key) do update set value = 'false', updated_at = now();

create or replace function public.loadq_my_membership()
returns json language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from drivers where id = uid) then
    return json_build_object('error', 'driver_required');
  end if;
  return (public.loadq_membership_status(uid)::jsonb || jsonb_build_object(
    'is_lead',      public.loadq_sheet_is_lead(),
    'show_card',    coalesce((select value::boolean from loadq_settings where key = 'access_card_visible'), false),
    'reference',    public.loadq_membership_ref(uid),
    'interac_to',   coalesce(nullif(public.loadq_setting('interac_central_to'), ''), null),
    'interac_name', coalesce(nullif(public.loadq_setting('interac_central_name'), ''), null),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('paid_at', p.paid_at, 'method', p.method,
                                   'amount_cents', p.amount_cents, 'period_to', p.period_to) order by p.paid_at desc)
                          from (select * from loadq_membership_payments where driver_id = uid
                                 order by paid_at desc limit 6) p), '[]'::jsonb)))::json;
end $$;
