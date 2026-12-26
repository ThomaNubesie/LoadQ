-- 2026-12-26 08:58 (Thomas: "yes promote and send it"): announce the monthly driver access to every driver
-- (in-app announcement + push in the driver's language), then switch the payment reminders on.
insert into public.loadq_announcements (key, image, title_fr, title_en, body_fr, body_en, link, link_fr, link_en) values (
 'driver_access_2027_01', null,
 'LOADQ — Accès chauffeur dès le 1er janvier', 'LOADQ — Driver access from January 1',
 'À partir du 1er janvier 2027, l''accès aux files LOADQ coûte 100 $ par mois, plus taxes (113 $). Payez dans l''application : Profil → Mon accès — par carte, par Interac avec votre référence personnelle, ou en comptant à un écrivain désigné au point de départ. Payer maintenant couvre janvier. Sans paiement, l''accès est suspendu le 4 janvier. Vous aurez aussi à accepter la nouvelle version de l''engagement dans l''application.',
 'From January 1, 2027, access to the LOADQ lines costs $100 a month plus tax ($113). Pay in the app: Profile → My access — by card, by Interac with your personal reference, or cash to a designated writer at the lot. Paying now covers January. Without payment, access is suspended on January 4. You''ll also be asked to accept the new version of the engagement in the app.',
 null, null, null)
on conflict (key) do nothing;

do $$
declare ids uuid[]; r record; n_push int := 0; rid bigint;
begin
  select array_agg(id) into ids from public.drivers where not coalesce(blocked, false);
  perform public.loadq__announce_to('driver_access_2027_01', ids);
  for r in select id, coalesce(locale, 'fr') not like 'en%' fr from public.drivers
            where not coalesce(blocked, false) and push_token is not null and push_token <> '' loop
    rid := public.loadq_push_driver(r.id,
      case when r.fr then 'LOADQ — Accès chauffeur dès le 1er janvier' else 'LOADQ — Driver access from January 1' end,
      case when r.fr then 'À partir du 1er janvier 2027, l''accès aux files LOADQ coûte 100 $ par mois, plus taxes (113 $). Payez dans l''application : Profil → Mon accès.'
           else 'From January 1, 2027, access to the LOADQ lines costs $100 a month plus tax ($113). Pay in the app: Profile → My access.' end,
      jsonb_build_object('kind', 'announce', 'ref', 'driver_access_2027_01'));
    insert into public.loadq_broadcast_log (broadcast, channel, target, req_id) values ('driver_access_2027_01', 'push', r.id::text, rid);
    n_push := n_push + 1;
  end loop;
  raise notice 'pushed %', n_push;
end $$;

update public.loadq_settings set value = 'true', updated_at = now() where key = 'membership_reminders_on';
