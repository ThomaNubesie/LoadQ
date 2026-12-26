-- 2026-12-26: Ontario tab filled from the official file ontario.ca served for r21418 (R21418_e.doc = O. Reg. 418/21 as made
-- 2021-06-03): ss. 6, 2 (1) and the carpool definitions, verbatim. Links relabelled: r21418 downloads a Word file.
update public.loadq_licensing_docs set
 heading_fr = 'Règlement de l''Ontario 418/21, article 6', heading_en = 'Ontario Regulation 418/21, section 6',
 note_fr = $ob$Texte officiel anglais du Règlement de l'Ontario 418/21 (Passenger Transportation Vehicles), version prise le 3 juin 2021, tel que publié sur ontario.ca. Cité par la Ville le 21 décembre 2026.$ob$, note_en = $ob$Official text of Ontario Regulation 418/21 (Passenger Transportation Vehicles), as made on June 3, 2021, as published on ontario.ca. Cited by the City on December 21, 2026.$ob$,
 body = $ob$Article 6 / Section 6 — Non-application of by-laws, s. 195.1 of the Act

6.  (1)  A business licensing by-law of a municipality that applies to owners, operators or drivers of vehicles providing passenger transportation for compensation does not apply in respect of a vehicle that is part of a class designated under subsection (2) that,
(a) travels between two points, at least one of which is outside the municipality; and
(b) does not take on and discharge the same passenger within the municipality.
(2)  The following are designated as classes of passenger transportation vehicles for the purposes of subsection (1):
1. Passenger transportation vehicles that have a valid U10 vehicle permit within the meaning of Regulation 628 of the Revised Regulations of Ontario, 1990 (Vehicle Permits) made under the Act.
2. Carpool vehicles described in paragraph 2 of subsection 2 (1).
(3)  For the purposes of clause (1) (a) and clause 195.1 (1) (a) of the Act, travelling between two points includes travelling between two points and making one or more stops along the route.

———

Article 2 (1), disposition 2 / Section 2 (1), paragraph 2 (cited in 6 (2) 2)

2.  (1)  This Regulation, except section 13, does not apply to a passenger transportation vehicle that belongs to one or more of the following classes of vehicles:
1. Ambulances or patient transfer services vehicles.
2. Carpool vehicles, if the carpool vehicle is transporting one or more passengers who are part of a carpool and the following criteria are met:
i. No fee is charged or paid to the driver, owner or lessee of the carpool vehicle for the passengers’ transportation, except an amount to reimburse the expenses of operating the motor vehicle on a non-profit basis.
ii. The driver of the carpool vehicle does not take passengers on more than one one-way or round trip in a day.

———

Article 1 (1) — définitions / definitions

“carpool” means an arrangement to transport persons on a one-way or round trip where the taking of passengers is incidental to the driver’s purpose for the trip and includes arrangements to transport persons on a round trip between the residences, or places reasonably convenient to the residences, of any or all of the driver and passengers and a common destination, including the driver’s and passengers’ place of employment or education, or a place reasonably convenient to the driver’s and passengers’ various places of employment or education; (“covoiturage”)
“carpool vehicle” means, subject to subsection (2), a motor vehicle that has seating for one to nine passengers and that is used in a carpool; (“véhicule de covoiturage”)$ob$,
 url_label_fr = 'Télécharger le texte officiel (Word) · ontario.ca', url_label_en = 'Download the official text (Word) · ontario.ca',
 updated_at = now()
where key = 'ontario_reg_s6';
update public.loadq_licensing_docs set
 url_label_fr = 'Règlement cité (fichier Word) · ontario.ca', url_label_en = 'Cited regulation (Word file) · ontario.ca', updated_at = now()
where key = 'city_ottawa_2026_12_21';