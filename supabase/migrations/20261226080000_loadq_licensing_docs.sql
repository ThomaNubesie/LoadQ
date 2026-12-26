-- 2026-12-26 (Thomas: "add a section on driver app called licensing … the email i got from mccumber and the
-- ontario and quebec laws allowing carpooling"). Mockup B chosen (tabs Ville / Ontario / Québec). One row per tab; the
-- driver app shows them read-only (app/(app)/licensing.tsx). body = the text exactly as written by its source;
-- NULL = not yet verified, the app shows « Texte officiel à venir ». Never fill body from memory: only from the
-- official text. Email rows also carry their header lines (from / title / sent_at / subject).
create table if not exists public.loadq_licensing_docs (
  key text primary key,
  sort int not null default 0,
  tab_fr text not null, tab_en text not null,
  heading_fr text, heading_en text,
  note_fr text, note_en text,
  from_name text, from_title text, sent_at timestamptz, subject text,
  body text,
  url text, url_label_fr text, url_label_en text,
  updated_at timestamptz not null default now()
);
alter table public.loadq_licensing_docs enable row level security;
drop policy if exists loadq_licensing_docs_read on public.loadq_licensing_docs;
create policy loadq_licensing_docs_read on public.loadq_licensing_docs for select to authenticated using (true);
grant select on public.loadq_licensing_docs to authenticated;

insert into public.loadq_licensing_docs (key, sort, tab_fr, tab_en, heading_fr, heading_en, note_fr, note_en,
  from_name, from_title, sent_at, subject, body, url, url_label_fr, url_label_en) values
 ('city_ottawa_2026_12_21', 1, 'Ville', 'City', null, null, null, null,
  'Tania McCumber, Ville d''Ottawa',
  'Program Manager, Enforcement / Gestionnaire de programme, Application',
  '2026-12-21 17:06:24+00',
  'RE: Unlicensed vehicle-for-hire activity at 140 George Street: our compliance, our evidence, and a request to work with you',
  E'Derick,\n\nA legal review has been completed of the service you provide, and it has been determined you are a carpooling service as you are completely rides to and from Ottawa to other jurisdictions and municipalities. This type of service is regulated by the province of Ontario and not subject to our Vehicle for Hire Bylaw as indicated in Section 6 of the Provincial Regulation.\n\nRegards,\n\nTania McCumber',
  'https://www.ontario.ca/laws/regulation/r21418', 'Voir le règlement cité · ontario.ca', 'See the cited regulation · ontario.ca'),
 ('ontario_reg_s6', 2, 'Ontario', 'Ontario',
  'Règlement de l''Ontario, article 6', 'Ontario regulation, section 6',
  'Cité par la Ville le 21 décembre 2026.', 'Cited by the City on December 21, 2026.',
  null, null, null, null, null,
  'https://www.ontario.ca/laws/regulation/r21418', 'Ouvrir sur ontario.ca', 'Open on ontario.ca'),
 ('quebec_trpa', 3, 'Québec', 'Québec',
  'Loi concernant le transport rémunéré de personnes par automobile (RLRQ, c. T-11.2)',
  'Act respecting remunerated passenger transportation by automobile (CQLR, c. T-11.2)',
  null, null, null, null, null, null, null,
  'https://www.legisquebec.gouv.qc.ca/fr/document/lc/T-11.2', 'Ouvrir sur LégisQuébec', 'Open on LégisQuébec')
on conflict (key) do nothing;
