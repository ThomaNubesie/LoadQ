-- 2026-12-26: Licensing tabs follow the app language + highlighted passages (Thomas approved the highlight mockups).
alter table public.loadq_licensing_docs
  add column if not exists body_fr text, add column if not exists body_en text,
  add column if not exists fr_is_translation boolean not null default false,
  add column if not exists en_is_translation boolean not null default false,
  add column if not exists legend_hl_fr text, add column if not exists legend_hl_en text,
  add column if not exists legend_cd_fr text, add column if not exists legend_cd_en text,
  add column if not exists tag_hl_fr text, add column if not exists tag_hl_en text,
  add column if not exists tag_cd_fr text, add column if not exists tag_cd_en text;

-- body_fr / body_en markup (driver app lib, licensing.tsx): '## ' heading line; [[h]]…[[/h]] orange block (key passage);
-- [[c]]…[[/c]] blue block (conditions); inline ==orange== and ++blue++. Text between the markers is verbatim.
-- The old plain `body` stays for app builds older than this screen version.
update public.loadq_licensing_docs set
  body_en = $lb$Derick,

A legal review has been completed of the service you provide, and ==it has been determined you are a carpooling service== as you are completely rides to and from Ottawa to other jurisdictions and municipalities. This type of service is regulated by the province of Ontario and ==not subject to our Vehicle for Hire Bylaw as indicated in Section 6 of the Provincial Regulation.==

Regards,

Tania McCumber$lb$, body_fr = $lb$Derick,

Un examen juridique du service que vous offrez a été effectué, et ==il a été déterminé que vous êtes un service de covoiturage==, puisque vos trajets se font uniquement à destination et en provenance d’Ottawa, vers d’autres territoires et municipalités. Ce type de service est réglementé par la province de l’Ontario et ==n’est pas assujetti à notre règlement sur les véhicules de location (Vehicle for Hire Bylaw), comme l’indique l’article 6 du règlement provincial.==

Salutations,

Tania McCumber$lb$, fr_is_translation = true,
  legend_hl_fr = 'Passage clé', legend_hl_en = 'Key passage', legend_cd_fr = 'Conditions à respecter', legend_cd_en = 'Conditions to meet',
  note_fr = 'L’article 6 renvoie aux véhicules de covoiturage de l’article 2 (1), disposition 2 : voir l’onglet Ontario.',
  note_en = 'Section 6 refers to the carpool vehicles in section 2 (1), paragraph 2: see the Ontario tab.',
  updated_at = now()
where key = 'city_ottawa_2026_12_21';

update public.loadq_licensing_docs set
  body_en = $lb$## Section 6 — Non-application of by-laws, s. 195.1 of the Act
[[h]]
6. (1) A business licensing by-law of a municipality that applies to owners, operators or drivers of vehicles providing passenger transportation for compensation does not apply in respect of a vehicle that is part of a class designated under subsection (2) that,
(a) travels between two points, at least one of which is outside the municipality; and
(b) does not take on and discharge the same passenger within the municipality.
[[/h]]
(2) The following are designated as classes of passenger transportation vehicles for the purposes of subsection (1):
1. Passenger transportation vehicles that have a valid U10 vehicle permit within the meaning of Regulation 628 of the Revised Regulations of Ontario, 1990 (Vehicle Permits) made under the Act.
[[h]]
2. Carpool vehicles described in paragraph 2 of subsection 2 (1).
[[/h]]
(3) For the purposes of clause (1) (a) and clause 195.1 (1) (a) of the Act, travelling between two points includes travelling between two points and making one or more stops along the route.

## Section 2 (1), paragraph 2 (cited in 6 (2) 2)
2. (1) This Regulation, except section 13, does not apply to a passenger transportation vehicle that belongs to one or more of the following classes of vehicles:
1. Ambulances or patient transfer services vehicles.
2. Carpool vehicles, if the carpool vehicle is transporting one or more passengers who are part of a carpool and the following criteria are met:
[[c]]
i. No fee is charged or paid to the driver, owner or lessee of the carpool vehicle for the passengers’ transportation, except an amount to reimburse the expenses of operating the motor vehicle on a non-profit basis.
ii. The driver of the carpool vehicle does not take passengers on more than one one-way or round trip in a day.
[[/c]]

## Section 1 (1) — definitions
“carpool” means an arrangement to transport persons on a one-way or round trip ++where the taking of passengers is incidental to the driver’s purpose for the trip++ and includes arrangements to transport persons on a round trip between the residences, or places reasonably convenient to the residences, of any or all of the driver and passengers and a common destination, including the driver’s and passengers’ place of employment or education, or a place reasonably convenient to the driver’s and passengers’ various places of employment or education; (“covoiturage”)
“carpool vehicle” means, subject to subsection (2), a motor vehicle that has seating for one to nine passengers and that is used in a carpool; (“véhicule de covoiturage”)$lb$, body_fr = null,
  legend_hl_fr = 'Passage cité par la Ville', legend_hl_en = 'Passage cited by the City',
  legend_cd_fr = 'Conditions à respecter', legend_cd_en = 'Conditions to meet',
  tag_hl_fr = 'CITÉ PAR LA VILLE', tag_hl_en = 'CITED BY THE CITY', tag_cd_fr = 'CONDITIONS', tag_cd_en = 'CONDITIONS',
  updated_at = now()
where key = 'ontario_reg_s6';

update public.loadq_licensing_docs set
  body_fr = $lb$## Article 168
168. À l’exception de l’article 167, les dispositions de la présente loi ne s’appliquent pas au transport de personnes par automobile dans les cas suivants :
1° le transport d’élèves organisé en vertu de la Loi sur l’instruction publique (chapitre I-13.3), de la Loi sur l’instruction publique pour les autochtones cris, inuit et naskapis (chapitre I-14) ou de la Loi sur l’enseignement privé (chapitre E-9.1);
2° le transport de courtoisie offert par un conducteur rémunéré par une entreprise, mais offert gratuitement aux clients de celle-ci;
3° le transport de personnes offert à l’occasion de baptêmes, de mariages ou de funérailles ou le transport de personnes par automobile antique de plus de 30 ans;
4° le transport par ambulance;
[[h]]
5° le covoiturage qui remplit les conditions prévues aux paragraphes 1° et 2° de l’article 151 et tout autre transport de personnes lorsque la somme versée pour le transport offert au moyen d’une même automobile n’excède pas le montant prévu par règlement du gouvernement.
[[/h]]

## Article 151
151. Pour l’application de l’article 150, le covoiturage s’entend du transport rémunéré de personnes par automobile qui remplit les conditions suivantes :
[[c]]
1° l’automobile utilisée est un véhicule de promenade au sens de l’article 4 du Code de la sécurité routière (chapitre C-24.2);
2° le chauffeur décide de la destination finale et la prise de passagers à bord est accessoire à la raison pour laquelle il se déplace;
[[/c]]
3° le chauffeur effectue au plus deux courses par jour n’excédant pas, ensemble, 13 heures, à moins que le point de départ et la destination finale de toutes les courses qu’il effectue dans une même journée ne soient situés sur le territoire d’une même communauté métropolitaine, en ce cas, il effectue au plus quatre courses par jour n’excédant pas, cumulativement, 100 km;
4° l’automobile est utilisée pour offrir du transport rémunéré de personnes seulement pour effectuer les courses visées au paragraphe 3°.
Une course visée au paragraphe 3° du premier alinéa débute à l’embarquement du premier passager et se termine au débarquement du dernier passager. Une telle course ne se termine même si tous les passagers débarquent à un même arrêt pourvu qu’un nouveau passager y embarque.

## Article 150
150. Le répondant d’un système de transport peut inscrire une personne et une automobile sans que les conditions prévues aux articles 47 et 49 soient remplies, lorsque cette personne agit comme chauffeur de cette automobile aux seules fins d’offrir du covoiturage et que cette automobile n’est pas utilisée à d’autres fins dans le cadre de ce système.$lb$, body_en = null,
  legend_hl_fr = 'Exclusion du covoiturage', legend_hl_en = 'Carpooling exclusion',
  legend_cd_fr = 'Conditions à respecter', legend_cd_en = 'Conditions to meet',
  tag_hl_fr = 'EXCLUSION', tag_hl_en = 'EXCLUSION',
  tag_cd_fr = 'CONDITIONS 1° ET 2° (RENVOI DE 168, 5°)', tag_cd_en = 'CONDITIONS 1° AND 2° (REFERRED TO IN 168, 5°)',
  updated_at = now()
where key = 'quebec_trpa';