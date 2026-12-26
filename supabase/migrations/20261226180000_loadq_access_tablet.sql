-- 2026-12-26: tablet page « Abonnements » (admin.loadq.ca/sheet/acces): who may take cash, and a receipt push to the
-- driver whenever a month is recorded (cash on the tablet, Interac matched, card paid).

-- Writers (and admins) the principal admin can designate to take cash, with the current flag.
create or replace function public.loadq_cash_collectors_list()
returns json language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.loadq_sheet_is_lead() then return json_build_object('ok', false, 'error', 'lead_only'); end if;
  return json_build_object('ok', true, 'people', coalesce((
    select json_agg(json_build_object('driver_id', d.id, 'name', d.full_name,
                                      'collects', exists (select 1 from loadq_cash_collectors c where c.driver_id = d.id))
                    order by d.full_name)
      from drivers d
     where d.id in (select driver_id from loadq_list_writer) or coalesce(d.is_admin, false)), '[]'::json));
end $$;
revoke all on function public.loadq_cash_collectors_list() from public, anon;
grant execute on function public.loadq_cash_collectors_list() to authenticated;

-- The board also says whether the viewer is the principal admin (for the designate panel).
create or replace function public.loadq_membership_board()
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v json;
begin
  if not exists (select 1 from drivers a where a.id = auth.uid() and a.is_admin)
     and not exists (select 1 from loadq_list_writer w where w.driver_id = auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select json_agg(x order by x.sort_key, x.paid_until, x.name) into v from (
    select d.id as driver_id, d.full_name as name, upper(left(d.id::text, 8)) as driver_number, d.phone,
           s->>'state' as state, (s->>'paid_until')::date as paid_until, (s->>'suspends_on')::date as suspends_on,
           (select m.pay_ref from loadq_memberships m where m.driver_id = d.id) as reference,
           case s->>'state' when 'suspended' then 0 when 'grace' then 1 when 'due_soon' then 2 when 'active' then 3 else 4 end as sort_key
      from drivers d cross join lateral (select public.loadq_membership_status(d.id)::jsonb s) z
     where not coalesce(d.blocked, false)) x;
  return json_build_object('enforced', public.loadq_require_membership(),
    'enforce_from', public.loadq_setting('membership_enforce_from'),
    'total_cents', public.loadq_membership_total_cents(),
    'can_take_cash', public.loadq_sheet_is_lead() or public.loadq_is_cash_collector(auth.uid()),
    'is_lead', public.loadq_sheet_is_lead(),
    'drivers', coalesce(v, '[]'::json));
end $$;

-- Receipt push: fires on every recorded month, whatever the method.
create or replace function public.loadq_membership_payment_receipt_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare fr boolean; amt text := replace(to_char(new.amount_cents / 100.0, 'FM999990D00'), '.', ',');
begin
  select coalesce(locale, 'fr') not like 'en%' into fr from drivers where id = new.driver_id;
  perform public.loadq_push_driver(new.driver_id,
    case when fr then 'Paiement reçu' else 'Payment received' end,
    case when fr then amt || ' $ reçu. Votre accès est actif jusqu''au ' || to_char(new.period_to, 'DD/MM/YYYY') || '.'
         else '$' || amt || ' received. Your access is active until ' || to_char(new.period_to, 'MM/DD/YYYY') || '.' end,
    jsonb_build_object('screen', 'access'));
  return new;
exception when others then return new;   -- a receipt must never undo a payment
end $$;
drop trigger if exists loadq_membership_payment_receipt on public.loadq_membership_payments;
create trigger loadq_membership_payment_receipt after insert on public.loadq_membership_payments
  for each row execute function public.loadq_membership_payment_receipt_trg();
