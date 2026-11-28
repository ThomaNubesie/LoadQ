-- LOADQ Règlement (governance & conduct rules), 2026-11-28. One text, every version kept.
-- Thomas: "editable on the website or tablet and available on every application";
-- edits = Thomas only (the lead admin); read = every signed-in driver (app, tablet, site).
create table if not exists public.loadq_rules_version (
  id          bigserial primary key,
  body        text not null,
  note        text,
  edited_by   uuid references public.drivers(id) on delete set null,
  edited_at   timestamptz not null default now()
);
alter table public.loadq_rules_version enable row level security;   -- RPCs only, no direct access

create or replace function public.loadq_rules_get()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when auth.uid() is null then jsonb_build_object('ok', false, 'error', 'sign_in')
  else coalesce((
    select jsonb_build_object('ok', true, 'version', v.id, 'body', v.body, 'note', v.note,
             'edited_at', v.edited_at, 'edited_by', d.full_name,
             'can_edit', public.loadq_sheet_is_lead())
      from public.loadq_rules_version v left join public.drivers d on d.id = v.edited_by
     order by v.id desc limit 1),
    jsonb_build_object('ok', true, 'version', 0, 'body', '', 'can_edit', public.loadq_sheet_is_lead())) end;
$$;

-- p_base = the version the editor started from; a stale save is refused rather than
-- silently overwriting a newer text.
create or replace function public.loadq_rules_save(p_body text, p_note text default null, p_base bigint default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_cur bigint; v_id bigint;
begin
  if not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  if nullif(btrim(coalesce(p_body, '')), '') is null then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  select max(id) into v_cur from public.loadq_rules_version;
  if p_base is not null and v_cur is not null and p_base <> v_cur then
    return jsonb_build_object('ok', false, 'error', 'stale', 'current', v_cur); end if;
  insert into public.loadq_rules_version (body, note, edited_by)
  values (p_body, nullif(btrim(coalesce(p_note, '')), ''), auth.uid()) returning id into v_id;
  return jsonb_build_object('ok', true, 'version', v_id);
end $$;

create or replace function public.loadq_rules_history(p_limit int default 30)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when not public.loadq_sheet_is_lead() then jsonb_build_object('ok', false, 'error', 'lead_only')
  else jsonb_build_object('ok', true, 'versions', coalesce((
    select jsonb_agg(jsonb_build_object('version', v.id, 'note', v.note, 'edited_at', v.edited_at,
             'edited_by', d.full_name, 'body', v.body) order by v.id desc)
      from (select * from public.loadq_rules_version order by id desc limit greatest(1, least(p_limit, 200))) v
      left join public.drivers d on d.id = v.edited_by), '[]'::jsonb)) end;
$$;

revoke all on function public.loadq_rules_get() from public, anon;
revoke all on function public.loadq_rules_save(text, text, bigint) from public, anon;
revoke all on function public.loadq_rules_history(int) from public, anon;
grant execute on function public.loadq_rules_get() to authenticated;
grant execute on function public.loadq_rules_save(text, text, bigint) to authenticated;
grant execute on function public.loadq_rules_history(int) to authenticated;

-- Version 1: the text drafted 2026-11-28 (supabase/seed/loadq-rules-v1.md).
insert into public.loadq_rules_version (body, note, edited_by)
select $rules$# LOADQ — Règlement de gouvernance et de conduite / Governance & Conduct Rules

## 1. Objet / Purpose

Ce règlement met par écrit les règles de la file LOADQ, pour qu'on puisse les consulter en cas de désaccord. *These rules put the LOADQ line's rules in writing, to consult when there is a disagreement.*

- Les règles marquées **(système)** sont déjà appliquées par l'app ou la tablette : le système fait foi. *Rules marked (système) are already enforced by the app or the tablet; the system is the record.*
- Les règles convenues de vive voix sont ajoutées à la section 9 au fur et à mesure. *Rules agreed verbally are added to section 9 as they are written down.*
- **À confirmer par Thomas :** qui tranche un désaccord, et si une décision peut être contestée. *To confirm: who settles a disagreement, and whether a decision can be appealed.*

## 2. Rôles / Roles

Chaque droit est attribué par nom ; un chauffeur sans rôle n'a aucun droit d'administration **(système)**. *Each right is granted by name; a driver with no role has no admin rights.*

| Rôle / Role | Qui (au 28 nov. 2026) | Peut / May |
| --- | --- | --- |
| Administrateur principal / Lead admin | Thomas Shalo | Tout : modifier le profil complet d'un chauffeur (nom, courriel, vérifié, bloqué), contrôle complet du tirage, approuver les documents, modifier ce règlement |
| Écrivains de la feuille / List writers | Thomas Shalo, Dolly Kilimba, Yannick Kid, Symplice Mekam, Dieudonné Yoba | Tenir la feuille sur la tablette : ajouter, échanger, déplacer, marquer absent, vendre des places, inscrire un nouveau chauffeur, rapports d'incident ; modifier le téléphone et le véhicule d'un chauffeur |
| Accorder l'urgence / Urgence granters | Thomas Shalo, Dolly Kilimba, Yannick Kid, Symplice Mekam | Accorder ou annuler une urgence (section 4) |
| Admins du tirage (UG) / Raffle admins | Thomas Shalo, Symplice Mekam, Dieudonné Yoba, Mobutu Lowa, Yannick Kid, Dolly Kilimba | Contrôle du tirage, code du lot, inscription jusqu'à 07 h 10 |
| Chauffeur / Driver | Tous les autres | Rejoindre la file, participer au tirage |

Jospin Leo n'a plus de droit d'administration depuis le 28 nov. 2026. *Jospin Leo holds no admin rights as of Nov 28, 2026.*

## 3. La file et le tirage du matin / The line and the morning raffle

Au Universal Grocery (UG), l'ordre du matin vient du tirage ; personne ne s'ajoute soi-même tant que le tirage n'est pas terminé **(système)**. *At Universal Grocery, the morning order comes from the raffle; nobody adds themselves until the raffle is over.*

| | 29 nov. – 15 déc. 2026 | À partir du 16 déc. / From Dec 16 |
| --- | --- | --- |
| Inscription / Registration | 05 h 00 – 06 h 45 | 05 h 00 – 06 h 02 |
| Tirage / Draw | 06 h 02 – 07 h 15 | 06 h 02 – 07 h 00 |
| Rappel / Reminder text | 06 h 15 | 05 h 45 |
| Cartes de la file / Line cards | 08 h 00 | 07 h 01 |

- **Admins du tirage :** peuvent s'inscrire jusqu'à 07 h 10, jusqu'à nouvel ordre **(système)**. *Raffle admins may register until 07:10, until further notice.*
- **Inscription tardive :** reçoit le prochain numéro après ceux tirés au chapeau **(système)**. *A late registrant gets the next number after the hat.*
- **Numéro fixe :** Thomas Shalo garde le n° 4 chaque jour, s'inscrit et participe de n'importe où, enregistrement automatique **(système)**. *Thomas holds a permanent #4, from anywhere, checked in automatically.*
- **Pendant le tirage,** l'app n'affiche que l'écran du tirage aux chauffeurs **(système)**. *During the raffle, drivers see only the raffle screen.*
- Après le tirage, la file est ouverte et l'ordre suit les numéros. *After the raffle the line is open and follows the numbers.*

## 4. Urgence

Une urgence fait passer un chauffeur devant, et il part avec 3 passagers **(système)**. *An urgence moves a driver up the line, and he leaves with 3 passengers.*

- **Qui l'accorde :** seulement Thomas Shalo, Dolly Kilimba, Yannick Kid et Symplice Mekam. *Only the four urgence granters.*
- **Où :** en tête de file (prochaine voiture à charger) ou au numéro choisi par celui qui l'accorde. *At the front, or at the number the granter chooses.*
- **Limite :** 1 par semaine (la semaine commence le lundi) et 2 par mois civil, par chauffeur **(système)**. *1 a week (weeks start Monday) and 2 a calendar month, per driver.*
- **Annulation :** une urgence annulée ne compte pas dans la limite, et le chauffeur garde son numéro **(système)**. *A cancelled urgence doesn't count, and the driver keeps his number.*
- Une raison peut être inscrite ; elle est conservée. *A reason can be entered and is kept.*

## 5. Changements à la file / Changes to the line

Tout changement qui fait reculer quelqu'un demande un admin ou le code d'autorisation, qui change deux fois par jour **(système)**. *Any change that pushes someone back needs an admin or the authorization code, which changes twice a day.*

| Action | Qui / Who | Effet / Effect |
| --- | --- | --- |
| Échanger deux chauffeurs / Swap | Écrivain + code (admin : sans code) | Les deux numéros sont échangés ; tous les autres, et les trous laissés exprès, restent en place |
| Déplacer à un numéro / Move | Écrivain + code (admin : sans code) | Le chauffeur va au numéro indiqué |
| Absent | Écrivain, sans code | Pas sur place à son tour : il sort complètement de la file ; s'il chargeait, la voiture suivante commence aussitôt |
| Réinsérer / Reinsert | Admin, ou écrivain + code | Remis à son ancien numéro ou au numéro choisi (vide = à la fin) |
| Rayer (départ) / Depart | Écrivain | Marque le chauffeur parti ; refusé tant qu'une place reste à encaisser |

Trop de codes erronés bloquent les essais pendant quelques minutes **(système)**. *Too many wrong codes lock attempts for a few minutes.*

## 6. Passagers, places et paiement / Passengers, seats and payment

Une voiture ne part pas tant qu'une place reste à encaisser **(système)**. *A car cannot leave while any seat is still owing.*

1. **Avant de vendre une place,** on montre au passager le chauffeur, le véhicule, le tarif et les frais, et on enregistre son accord ou son refus (Guide des véhicules de transport privé, Ottawa) **(système)**. *Before a seat is sold, the passenger is shown the driver, vehicle, fare and fee, and their yes or no is recorded.*
2. **Paiement :** lien de carte (Stripe) ou virement Interac avec la référence de la place. *Card link or Interac with the seat's reference.*
3. **Libérer une place** non payée : un écrivain peut le faire. Une place **payée** ne se libère pas sur la tablette : il faut un remboursement **(système)**. *An unpaid seat can be released; a paid seat needs a refund instead.*
4. **Au départ,** le montant des places payées est figé et ne change plus **(système)**. *At departure, the paid amount is frozen.*
5. **Interac marqué à la main** sans preuve : le versement au chauffeur reste bloqué jusqu'à vérification **(système)**. *A manually marked payment holds the driver's payout until checked.*

## 7. Documents et vérification / Documents and verification

Un chauffeur est **vérifié** seulement quand ses 7 documents sont approuvés et non expirés **(système)**. *A driver is verified only when all 7 documents are approved and unexpired.*

1. Permis de conduire / Driver's licence
2. Assurance / Insurance
3. Immatriculation / Vehicle registration
4. Vérification policière, secteur vulnérable (annuelle) / Police record check, vulnerable sector (yearly)
5. Relevé de conduite (annuel) / Driving record (yearly)
6. Déclaration signée : aucune accusation en cours (annuelle) / Signed declaration, no outstanding charges (yearly)
7. Certificat de sécurité du véhicule / Safety Standards Certificate

- Un écrivain peut photographier les documents à l'inscription ou plus tard dans le profil du chauffeur ; un admin les approuve ensuite. *Writers can photograph documents at sign-up or later from the profile; an admin approves them.*
- Un document expiré retire la vérification. *An expired document removes verification.*

## 8. Incidents et désaccords / Incidents and disagreements

Les incidents au point de départ se consignent sur la tablette, avec photos ou vidéo. *Incidents at the lot are logged on the tablet, with photos or video.*

1. **Rapport d'incident** (lien en haut de la feuille) : numéro d'incident, date, heure, lieu, véhicule, description. *Incident report from the top of the sheet.*
2. **Preuve :** photo ou vidéo prise sur la tablette, max 50 Mo par fichier ; filmer court. *Evidence: photo or video, 50 MB max per file.*
3. **Envoi :** le rapport bilingue part aux destinataires cochés, avec les photos et un lien sécurisé de 7 jours par fichier ; chaque envoi est consigné **(système)**. *The bilingual report goes to the ticked recipients with a 7-day link per file; every send is logged.*
4. **Hors ligne :** noter sur papier, puis saisir dès le retour du réseau. *Offline: write it on paper, enter it when back online.*
5. **Décision et appel :** à confirmer par Thomas (voir section 1). *Who decides and how to appeal: to confirm.*

## 9. Règles convenues de vive voix / Rules agreed verbally

Cette section reste à remplir par Thomas : une ligne par règle, avec la date à laquelle elle a été convenue. *To be filled in by Thomas: one row per rule, with the date it was agreed.*

| N° | Règle / Rule | Convenue le / Agreed on | Si non respectée / If broken |
| --- | --- | --- | --- |
| 9.1 | | | |
| 9.2 | | | |
| 9.3 | | | |

Pistes à trancher, déjà prévues comme cases dans le rapport d'incident : *Topics to decide, already listed as boxes on the incident report:*

- [ ] Sollicitation de passagers / Soliciting passengers
- [ ] Paiement comptant / Cash payment
- [ ] Passager hélé dans la rue / Hailed passenger
- [ ] Chauffeur sans permis / Driver without a licence
- [ ] Qui tranche un désaccord, et comment le contester / Who settles a disagreement, and how to appeal
$rules$, 'Version 1 — rédigée le 28 nov. 2026', '329b4603-355c-4058-895c-37826ef147ca'
where not exists (select 1 from public.loadq_rules_version);
