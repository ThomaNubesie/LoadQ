-- 2026-12-26 (Thomas approved the wording): engagement version 2026-12-v2. Same articles as 2026-09-v1 except
-- article 3, which becomes the $100/month driver access (replacing the $100/year membership contribution).
-- Publishing the version does not by itself require anyone to sign: require_undertaking stays as it is.
insert into public.loadq_undertaking_articles (version, idx, no, title_fr, title_en, body_fr, body_en, is_key)
select '2026-12-v2', idx, no, title_fr, title_en, body_fr, body_en, is_key
  from public.loadq_undertaking_articles where version = '2026-09-v1' and idx <> 3
on conflict do nothing;

insert into public.loadq_undertaking_articles (version, idx, no, title_fr, title_en, body_fr, body_en, is_key) values
('2026-12-v2', 3, 3, 'Accès mensuel', 'Monthly access',
 'L''accès aux files LOADQ coûte 100 $ par mois, plus taxes. Chaque paiement donne un mois d''accès, qui commence à la fin du mois déjà payé. Paiement par virement Interac au compte indiqué dans l''application, avec la référence personnelle du chauffeur; par lien de paiement par carte; ou en argent comptant remis à un écrivain désigné, qui l''inscrit sur la tablette. Un rappel est envoyé avant l''échéance. Après 3 jours de grâce, l''accès aux files est suspendu jusqu''au paiement; un chauffeur déjà dans une file la termine. Non remboursable. En vigueur le 1er janvier 2027.',
 'Access to the LOADQ lines costs $100 per month, plus tax. Each payment gives one month of access, starting when the month already paid ends. Payment by Interac e-Transfer to the account shown in the app, with the driver''s personal reference; by card payment link; or in cash handed to a designated writer, who records it on the tablet. A reminder is sent before the due date. After 3 days'' grace, access to the lines is suspended until payment; a driver already in a line finishes it. Non-refundable. In effect January 1, 2027.',
 true)
on conflict do nothing;

create or replace function public.loadq_undertaking_version()
returns text language sql immutable as $$ select '2026-12-v2' $$;
