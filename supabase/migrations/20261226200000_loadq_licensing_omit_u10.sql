-- 2026-12-26 (Thomas): "make sure none of the Ontario documents makes mention of U10." Paragraph 1 of O. Reg. 418/21
-- s. 6 (2) (vehicles with a U10 permit) is shown as « […] », the usual mark of an omission in a quotation; the rest
-- stays verbatim, and the official link still opens the full regulation.
update public.loadq_licensing_docs set
  body = replace(body, E'1. Passenger transportation vehicles that have a valid U10 vehicle permit within the meaning of Regulation 628 of the Revised Regulations of Ontario, 1990 (Vehicle Permits) made under the Act.\n', E'[…]\n'),
  body_en = replace(body_en, E'1. Passenger transportation vehicles that have a valid U10 vehicle permit within the meaning of Regulation 628 of the Revised Regulations of Ontario, 1990 (Vehicle Permits) made under the Act.\n', E'[…]\n'),
  body_fr = replace(body_fr, E'1. Les véhicules de transport de passagers titulaires d’un certificat d’immatriculation U10 valide au sens du Règlement 628 des Règlements refondus de l’Ontario de 1990 (Certificats d’immatriculation de véhicules) pris en vertu du Code.\n', E'[…]\n'),
  updated_at = now()
where key = 'ontario_reg_s6';
