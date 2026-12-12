-- (1) The automatic document check no longer rejects: a 'reject' verdict becomes 'uncertain' (« à vérifier ») with its
--     reason, and the document stays submitted for a person (Thomas, 2026-12-11).
-- (2) Ralph Dorestant: his second Toyota C-HR (plate CXY876, never used) deactivated — his registration is DLZX760.
CREATE OR REPLACE FUNCTION public.loadq_doc_machine_review(p_doc uuid, p_status text, p_extracted jsonb DEFAULT NULL::jsonb, p_notes text DEFAULT NULL::text, p_expiry date DEFAULT NULL::date)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.loadq_driver_documents;
begin
  if not public.loadq_is_admin_or_service() then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_status not in ('pass','reject','uncertain','error') then
    return json_build_object('ok', false, 'error', 'bad_status'); end if;

  select * into d from loadq_driver_documents where id = p_doc;
  if d.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;

  -- 2026-12-11 (Thomas): the machine never rejects by itself any more — it rejected readable documents (Ralph Dorestant's
  -- insurance and registration). A 'reject' is stored as 'uncertain' with the reason, for a person to decide.
  if p_status = 'reject' then
    p_notes := 'rejet automatique proposé — à vérifier : ' || coalesce(p_notes, '');
    p_status := 'uncertain';
  end if;

  update loadq_driver_documents
     set machine_status = p_status,
         machine_at     = now(),
         machine_notes  = p_notes,
         extracted      = coalesce(p_extracted, extracted),
         -- the expiry the machine read wins over the one the driver typed: it comes off the
         -- document itself, which is the thing the City will look at
         expires_on     = coalesce(p_expiry, expires_on),
         status         = case when p_status = 'reject' then 'rejected' else status end,
         review_notes   = case when p_status = 'reject' then p_notes else review_notes end,
         updated_at     = now()
   where id = p_doc;

  return json_build_object('ok', true, 'status', p_status, 'auto_rejected', false);
end $function$;

update public.vehicles set is_active = false
 where id = '5346d5d3-ebbf-48d4-889f-e20ea333f476' and driver_id = 'cd0cce3f-50f8-449f-ad3b-f081d0e0e937' and plate = 'CXY876';
