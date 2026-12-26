-- 2026-12-26: Québec tab filled from the official PDF (T-11.2, à jour au 15 octobre 2026): arts 150, 151, 168 verbatim.
update public.loadq_licensing_docs set
 heading_fr = 'Loi concernant le transport rémunéré de personnes par automobile (RLRQ, c. T-11.2), articles 150, 151 et 168',
 heading_en = 'Act respecting remunerated passenger transportation by automobile (CQLR, c. T-11.2), sections 150, 151 and 168',
 note_fr = $qb$Texte officiel, à jour au 15 octobre 2026 (Éditeur officiel du Québec). Le montant visé à l’article 168, 5° est fixé par un règlement du gouvernement, non reproduit ici.$qb$, note_en = $qb$Official French text, up to date as of October 15, 2026 (Éditeur officiel du Québec). The amount referred to in section 168, para. 5 is set by a government regulation, not reproduced here.$qb$, body = $qb$150. Le répondant d’un système de transport peut inscrire une personne et une automobile sans que les conditions prévues aux articles 47 et 49 soient remplies, lorsque cette personne agit comme chauffeur de cette automobile aux seules fins d’offrir du covoiturage et que cette automobile n’est pas utilisée à d’autres fins dans le cadre de ce système.

151. Pour l’application de l’article 150, le covoiturage s’entend du transport rémunéré de personnes par automobile qui remplit les conditions suivantes :
1° l’automobile utilisée est un véhicule de promenade au sens de l’article 4 du Code de la sécurité routière (chapitre C-24.2);
2° le chauffeur décide de la destination finale et la prise de passagers à bord est accessoire à la raison pour laquelle il se déplace;
3° le chauffeur effectue au plus deux courses par jour n’excédant pas, ensemble, 13 heures, à moins que le point de départ et la destination finale de toutes les courses qu’il effectue dans une même journée ne soient situés sur le territoire d’une même communauté métropolitaine, en ce cas, il effectue au plus quatre courses par jour n’excédant pas, cumulativement, 100 km;
4° l’automobile est utilisée pour offrir du transport rémunéré de personnes seulement pour effectuer les courses visées au paragraphe 3°.

Une course visée au paragraphe 3° du premier alinéa débute à l’embarquement du premier passager et se termine au débarquement du dernier passager. Une telle course ne se termine même si tous les passagers débarquent à un même arrêt pourvu qu’un nouveau passager y embarque.

168. À l’exception de l’article 167, les dispositions de la présente loi ne s’appliquent pas au transport de personnes par automobile dans les cas suivants :
1° le transport d’élèves organisé en vertu de la Loi sur l’instruction publique (chapitre I-13.3), de la Loi sur l’instruction publique pour les autochtones cris, inuit et naskapis (chapitre I-14) ou de la Loi sur l’enseignement privé (chapitre E-9.1);
2° le transport de courtoisie offert par un conducteur rémunéré par une entreprise, mais offert gratuitement aux clients de celle-ci;
3° le transport de personnes offert à l’occasion de baptêmes, de mariages ou de funérailles ou le transport de personnes par automobile antique de plus de 30 ans;
4° le transport par ambulance;
5° le covoiturage qui remplit les conditions prévues aux paragraphes 1° et 2° de l’article 151 et tout autre transport de personnes lorsque la somme versée pour le transport offert au moyen d’une même automobile n’excède pas le montant prévu par règlement du gouvernement.$qb$, updated_at = now()
where key = 'quebec_trpa';