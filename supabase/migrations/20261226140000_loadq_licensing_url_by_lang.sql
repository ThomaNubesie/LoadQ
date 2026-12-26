-- 2026-12-26 (Thomas: "give french drivers the french file"): a link per app language. The app uses url_fr / url_en
-- for the driver's language, else `url`. ontario.ca/fr/lois/reglement/r21418 serves R21418_f.doc (the official French
-- text of Règl. de l'Ont. 418/21 — the file Thomas downloaded from it on 12-26).
alter table public.loadq_licensing_docs add column if not exists url_fr text, add column if not exists url_en text;
update public.loadq_licensing_docs set url_fr = 'https://www.ontario.ca/fr/lois/reglement/r21418',
  url_label_fr = 'Règlement cité (fichier Word, français) · ontario.ca', updated_at = now()
 where key = 'city_ottawa_2026_12_21';
update public.loadq_licensing_docs set url_fr = 'https://www.ontario.ca/fr/lois/reglement/r21418',
  url_label_fr = 'Télécharger le texte officiel français (Word) · ontario.ca', updated_at = now()
 where key = 'ontario_reg_s6';
