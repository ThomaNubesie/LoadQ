-- Thomas, 2026-12-11: documents rejected by the machine alone (never looked at by a person) go back to « à vérifier »
-- (status pending, machine verdict uncertain), unless the driver has since sent one that is approved or pending.
-- The old duplicate account (zz-DOUBLON) is left alone.
update public.loadq_driver_documents x
   set status = 'pending', machine_status = 'uncertain', review_notes = null,
       machine_notes = 'rejet automatique proposé — à vérifier : ' || coalesce(x.machine_notes, ''), updated_at = now()
 where x.status = 'rejected' and x.machine_status = 'reject' and x.reviewed_at is null
   and not exists (select 1 from public.loadq_driver_documents y where y.driver_id = x.driver_id and y.doc_type = x.doc_type
                     and y.id <> x.id and y.status in ('approved', 'pending'))
   and not exists (select 1 from public.drivers d where d.id = x.driver_id and d.full_name like 'zz-%');
