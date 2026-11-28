-- Tablet sign-in with the phone number on file (2026-11-28, Thomas: "they should be able to sign
-- in with their phone number on file"). Writers (and admins) only. The edge function
-- loadq-writer-phone-login texts a 6-digit code from the LoadQ number and, once it checks out,
-- hands back a one-time sign-in token for that writer's own account. Codes are stored HASHED,
-- expire after 10 minutes, allow 5 tries, and a phone gets at most 3 codes per 15 minutes.
create table if not exists public.loadq_phone_login_code (
  id          bigserial primary key,
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  phone       text not null,                 -- last 10 digits, as matched
  code_hash   text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  attempts    int not null default 0,
  used_at     timestamptz
);
create index if not exists loadq_phone_login_code_phone on public.loadq_phone_login_code (phone, created_at desc);
alter table public.loadq_phone_login_code enable row level security;   -- service role only, no policies

-- Who may sign in with this phone: a list writer or an admin whose drivers.phone matches the
-- last 10 digits. Service role only (called by the edge function before anyone is signed in).
create or replace function public.loadq_writer_by_phone(p_digits text)
returns table (driver_id uuid, full_name text, email text)
language sql stable security definer set search_path to 'public' as $$
  select d.id, d.full_name, u.email
    from public.drivers d join auth.users u on u.id = d.id
   where right(regexp_replace(coalesce(d.phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), 10)
     and length(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g')) >= 10
     and coalesce(d.blocked, false) = false
     and (coalesce(d.is_admin, false) or exists (select 1 from public.loadq_list_writer w where w.driver_id = d.id))
     and u.email is not null
   order by d.is_admin desc nulls last
   limit 1;
$$;
revoke all on function public.loadq_writer_by_phone(text) from public, anon, authenticated;
grant execute on function public.loadq_writer_by_phone(text) to service_role;
