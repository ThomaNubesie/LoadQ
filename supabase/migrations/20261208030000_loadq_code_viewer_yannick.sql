-- Yannick Kid may see the tablet's authorisation code for moves (Thomas, 2026-12-08: "yannick [kid] needs to
-- be given access to changes through code"). Narrow: he is NOT made an admin; only the code is opened to him.
create table if not exists public.loadq_code_viewer (
  driver_id uuid primary key references public.drivers(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.loadq_code_viewer enable row level security;
revoke all on public.loadq_code_viewer from anon, authenticated;

create or replace function public.loadq_can_see_code()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false)
      or exists (select 1 from public.loadq_code_viewer v where v.driver_id = auth.uid())
$$;
revoke all on function public.loadq_can_see_code() from public, anon;
grant execute on function public.loadq_can_see_code() to authenticated;

CREATE OR REPLACE FUNCTION public.loadq_admin_code_current()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_start timestamptz; v_code text; v_row public.loadq_admin_code;
begin
  if not public.loadq_can_see_code() then
    return jsonb_build_object('ok',false,'error','not_admin');
  end if;
  v_start := public.loadq_code_window_start();
  select * into v_row from public.loadq_admin_code where valid_from = v_start;
  if not found then
    v_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    insert into public.loadq_admin_code (code, valid_from, valid_to)
    values (v_code, v_start, v_start + interval '12 hours')
    on conflict (valid_from) do nothing;
    select * into v_row from public.loadq_admin_code where valid_from = v_start;
  end if;
  return jsonb_build_object('ok',true,'code',v_row.code,
    'valid_from',v_row.valid_from,'valid_to',v_row.valid_to,
    'expires_in_minutes', greatest(0, round(extract(epoch from (v_row.valid_to - now()))/60)));
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_list_writer_me()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'driver_id', auth.uid(),
    'name', (select d.full_name from public.drivers d where d.id = auth.uid()),
    'is_admin', coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false),
    'can_write', public.loadq_can_write_list(null),
    'can_code', public.loadq_can_see_code(),
    'writers', coalesce((select jsonb_agg(jsonb_build_object('driver_id', w.driver_id, 'name', d.full_name)
                          order by d.full_name)
                         from public.loadq_list_writer w join public.drivers d on d.id = w.driver_id), '[]'::jsonb)
  );
$function$;

insert into public.loadq_code_viewer (driver_id, note)
values ('9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 'Yannick Kid — Thomas 2026-12-08') on conflict do nothing;
