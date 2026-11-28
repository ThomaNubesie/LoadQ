-- Driver-document photos taken on the tablet were NEVER stored: the ddoc_*_writer storage
-- policies test `exists (select 1 from loadq_list_writer where driver_id = auth.uid())`, but
-- that subquery runs as the caller and loadq_list_writer is RLS-protected, so the writer
-- cannot see their own row and every upload is denied ("new row violates row-level security
-- policy"). The old new-driver form ignored the error, so it went unnoticed. Found by the live
-- end-to-end test 2026-11-28. Use the SECURITY DEFINER writer check instead.
drop policy if exists ddoc_ins_writer on storage.objects;
create policy ddoc_ins_writer on storage.objects for insert to authenticated
  with check (bucket_id = 'driver-docs' and public.loadq_can_write_list(null));

drop policy if exists ddoc_sel_writer on storage.objects;
create policy ddoc_sel_writer on storage.objects for select to authenticated
  using (bucket_id = 'driver-docs' and public.loadq_can_write_list(null));

drop policy if exists ddoc_upd_writer on storage.objects;
create policy ddoc_upd_writer on storage.objects for update to authenticated
  using (bucket_id = 'driver-docs' and public.loadq_can_write_list(null));
