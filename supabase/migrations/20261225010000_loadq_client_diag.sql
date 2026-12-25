-- 2026-12-25 (Thomas: "still nothing on both" — tapping the new-lot notification opens nothing in either app).
-- Remote diagnostics: the app records each notification tap (payload + running OTA update + any routing error), and
-- admins' app boots (which update is running). Insert-only for the signed-in user; read with the service role.
create table if not exists public.loadq_client_diag (
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  kind text not null,
  payload jsonb
);
alter table public.loadq_client_diag enable row level security;
drop policy if exists loadq_client_diag_insert_own on public.loadq_client_diag;
create policy loadq_client_diag_insert_own on public.loadq_client_diag for insert to authenticated
  with check (user_id = (select auth.uid()) and kind in ('push_tap', 'push_route_error'));
grant insert on public.loadq_client_diag to authenticated;
grant usage on sequence public.loadq_client_diag_id_seq to authenticated;

-- boot log, admins only (the check is server-side, so ordinary users never write one)
create or replace function public.loadq_diag_boot(p_payload jsonb) returns void
language sql security definer set search_path to 'public' as $$
  insert into public.loadq_client_diag (user_id, kind, payload)
  select auth.uid(), 'boot', p_payload
   where public.loadq_is_admin() or public.loadq_sheet_is_lead()
      or exists (select 1 from public.passengers p join public.drivers d on right(regexp_replace(coalesce(d.phone,''),'\D','','g'),10) = right(regexp_replace(coalesce(p.phone,''),'\D','','g'),10)
                  where p.id = auth.uid() and d.is_admin)
$$;
revoke all on function public.loadq_diag_boot(jsonb) from public, anon;
grant execute on function public.loadq_diag_boot(jsonb) to authenticated;
