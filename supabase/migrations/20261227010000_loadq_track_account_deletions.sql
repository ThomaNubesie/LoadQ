-- 2026-12-27 (Thomas: "can we track deletes?" … "going forward"): two driver accounts vanished
-- around Dec 25 with no trace of how — delete_my_account (the app's « Supprimer mon compte ») never wrote a log, and
-- loadq_deletion_log is only written by the web deletion page. These triggers record EVERY deletion of a driver,
-- passenger or login, whatever deleted it: the app, the web page, the tablet, Kolis, the dashboard or SQL.
-- Kept: who it was (name, driver number, role), when, and how. Phone and e-mail are kept only as hashes.
create table if not exists public.loadq_account_deletions (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  user_id       uuid not null,
  record        text not null check (record in ('driver', 'passenger', 'login')),
  name          text,
  driver_number text,
  phone_hash    text,
  email_hash    text,
  method        text not null,      -- self | admin | server | auth_admin | dashboard_sql | other
  actor_id      uuid,
  actor_name    text,
  db_user       text,
  jwt_role      text
);
create index if not exists loadq_account_deletions_at on public.loadq_account_deletions (at desc);
create index if not exists loadq_account_deletions_user on public.loadq_account_deletions (user_id);
alter table public.loadq_account_deletions enable row level security;   -- read through the database only

create or replace function public.loadq__h(p text)
returns text language sql immutable as $$
  select case when nullif(btrim(coalesce(p, '')), '') is null then null
              else encode(extensions.digest(lower(btrim(p)), 'sha256'), 'hex') end
$$;

create or replace function public.loadq__log_deletion(p_user uuid, p_record text, p_name text, p_number text,
                                                      p_phone text, p_email text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); role_claim text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
        su text := session_user; m text; actor text;
begin
  m := case
         when uid is not null and uid = p_user then 'self'                  -- the person's own app (LoadQ or Kolis)
         when uid is not null then 'admin'                                  -- another signed-in person (tablet / admin)
         when role_claim = 'service_role' then 'server'                     -- edge function: web deletion page, jobs
         when su = 'supabase_auth_admin' then 'auth_admin'                  -- Auth admin API / dashboard Users page
         when su in ('postgres', 'supabase_admin') then 'dashboard_sql'     -- SQL editor or a direct database connection
         else 'other' end;
  if uid is not null and uid <> p_user then select full_name into actor from drivers where id = uid; end if;
  insert into loadq_account_deletions (user_id, record, name, driver_number, phone_hash, email_hash, method,
                                       actor_id, actor_name, db_user, jwt_role)
  values (p_user, p_record, p_name, p_number, public.loadq__h(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')),
          public.loadq__h(p_email), m, case when uid <> p_user then uid end, actor, su, role_claim);
exception when others then null;   -- a log must never block a deletion someone is entitled to
end $$;
revoke all on function public.loadq__log_deletion(uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.loadq__drivers_deleted_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.loadq__log_deletion(old.id, 'driver', old.full_name, upper(left(old.id::text, 8)), old.phone,
    (select email from auth.users where id = old.id));
  return old;
end $$;
drop trigger if exists loadq_drivers_deleted on public.drivers;
create trigger loadq_drivers_deleted before delete on public.drivers for each row execute function public.loadq__drivers_deleted_trg();

create or replace function public.loadq__passengers_deleted_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.loadq__log_deletion(old.id, 'passenger', old.full_name, null, old.phone,
    (select email from auth.users where id = old.id));
  return old;
end $$;
drop trigger if exists loadq_passengers_deleted on public.passengers;
create trigger loadq_passengers_deleted before delete on public.passengers for each row execute function public.loadq__passengers_deleted_trg();

create or replace function public.loadq__login_deleted_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.loadq__log_deletion(old.id, 'login', null, null, old.phone, old.email);
  return old;
end $$;
drop trigger if exists loadq_login_deleted on auth.users;
create trigger loadq_login_deleted before delete on auth.users for each row execute function public.loadq__login_deleted_trg();
