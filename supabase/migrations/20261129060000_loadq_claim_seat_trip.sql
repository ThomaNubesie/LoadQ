-- "Un trajet manque ?" (2026-11-29): a passenger whose lot trip did not attach by phone (they
-- registered another number) types the reference from their text (LQ-XXXX) to claim it.
-- A group reference claims every seat of the group. Only unclaimed trips; 10 wrong tries per
-- hour per account.
create table if not exists public.loadq_claim_attempt (
  id bigserial primary key, user_id uuid not null, at timestamptz not null default now(), ok boolean not null
);
create index if not exists loadq_claim_attempt_user on public.loadq_claim_attempt (user_id, at desc);
alter table public.loadq_claim_attempt enable row level security;

create or replace function public.loadq_claim_seat_trip(p_reference text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
        n_free int; n_mine int; n_other int;
begin
  if me is null then return jsonb_build_object('ok', false, 'error', 'sign_in'); end if;
  if not exists (select 1 from public.passengers where id = me) then
    return jsonb_build_object('ok', false, 'error', 'not_a_passenger'); end if;
  if (select count(*) from public.loadq_claim_attempt where user_id = me and not ok and at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts'); end if;
  if v_ref !~ '^LQ-[A-Z0-9]{4,6}$' then
    insert into public.loadq_claim_attempt (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'error', 'bad_format'); end if;

  select count(*) filter (where passenger_id is null), count(*) filter (where passenger_id = me),
         count(*) filter (where passenger_id is not null and passenger_id <> me)
    into n_free, n_mine, n_other
    from public.loadq_seat_trips where upper(reference) = v_ref;

  if n_free = 0 and n_mine = 0 and n_other = 0 then
    insert into public.loadq_claim_attempt (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if n_free = 0 and n_mine > 0 then return jsonb_build_object('ok', true, 'already', true, 'seats', n_mine); end if;
  if n_free = 0 and n_other > 0 then
    insert into public.loadq_claim_attempt (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'error', 'already_claimed'); end if;

  update public.loadq_seat_trips set passenger_id = me where upper(reference) = v_ref and passenger_id is null;
  insert into public.loadq_claim_attempt (user_id, ok) values (me, true);
  return jsonb_build_object('ok', true, 'seats', n_free);
end $$;
revoke all on function public.loadq_claim_seat_trip(text) from public, anon;
grant execute on function public.loadq_claim_seat_trip(text) to authenticated;
