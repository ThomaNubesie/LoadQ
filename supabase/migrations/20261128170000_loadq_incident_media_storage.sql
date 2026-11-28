-- Incident photo/video uploads were refused ("Téléversement impossible"): the private
-- incident-media bucket had NO storage.objects policies, so every upload from the tablet
-- was denied by RLS. List writers (the same check every loadq_incident_* RPC uses) may now
-- upload and read back; nobody can overwrite or delete (evidence is append-only — the
-- upload uses upsert:false, and the send function reads with the service role).
drop policy if exists "incident-media writers insert" on storage.objects;
create policy "incident-media writers insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'incident-media' and public.loadq_can_write_list(null));

drop policy if exists "incident-media writers read" on storage.objects;
create policy "incident-media writers read" on storage.objects
  for select to authenticated
  using (bucket_id = 'incident-media' and public.loadq_can_write_list(null));
