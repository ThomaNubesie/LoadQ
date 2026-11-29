-- "Deferred deep link" for passengers (2026-11-29, Thomas: the download link should take them
-- straight to passenger sign-up). The App Store / Google Play drop the link on a fresh install,
-- so loadq.ca/get/passager records the visit and the app asks on first open.
-- Only a salted hash of the network address is kept (IPv6: its /64), with the platform and the
-- intent; rows live 2 hours. Service role only (the edge function loadq-install-hint).
create table if not exists public.loadq_install_hint (
  id         bigserial primary key,
  key_hash   text not null,
  platform   text,
  intent     text not null check (intent in ('passenger')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
create index if not exists loadq_install_hint_key on public.loadq_install_hint (key_hash, created_at desc);
alter table public.loadq_install_hint enable row level security;

-- ── Passenger app invite (wording pending Thomas's approval when written) ──────────────────────
-- When a seat sold at the lot becomes PAID (Interac match, card, cash), text the passenger the
-- download link — once per phone number, ever, and never if a passenger account already has it.
create table if not exists public.loadq_passenger_app_invite (
  phone_digits text primary key,          -- last 10 digits
  seat_id      uuid,
  sent_at      timestamptz not null default now()
);
alter table public.loadq_passenger_app_invite enable row level security;

create or replace function public.loadq_seat_paid_app_invite()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_digits text; v_key text; v_first text; v_body text;
begin
  if NEW.status <> 'paid' or OLD.status = 'paid' or NEW.channel <> 'point' then return NEW; end if;
  v_digits := right(regexp_replace(coalesce(NEW.passenger_phone, ''), '\D', '', 'g'), 10);
  if length(v_digits) <> 10 then return NEW; end if;
  if exists (select 1 from public.passengers p where right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = v_digits) then return NEW; end if;
  insert into public.loadq_passenger_app_invite (phone_digits, seat_id) values (v_digits, NEW.id)
  on conflict (phone_digits) do nothing;
  if not found then return NEW; end if;     -- already invited once

  v_first := initcap(split_part(btrim(coalesce(NEW.passenger_name, '')), ' ', 1));
  v_body := 'Bienvenue chez LOADQ' || case when v_first <> '' then ', ' || v_first else '' end || ' ! '
    || 'Téléchargez l''app LoadQ pour réserver vos prochains trajets : https://loadq.ca/get/passager — à l''ouverture, choisissez « Passager ».'
    || E'\n\n'
    || 'Welcome to LOADQ' || case when v_first <> '' then ', ' || v_first else '' end || '! '
    || 'Get the LoadQ app to book your next rides: https://loadq.ca/get/passager — when it opens, choose "Passenger".';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-send-sms',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('to', '+1' || v_digits, 'body', v_body));
  return NEW;
exception when others then return NEW;   -- never block a payment on the invite
end $$;
revoke all on function public.loadq_seat_paid_app_invite() from public, anon, authenticated;

drop trigger if exists loadq_seat_paid_app_invite_trg on public.loadq_seats;
create trigger loadq_seat_paid_app_invite_trg after update of status on public.loadq_seats
  for each row execute function public.loadq_seat_paid_app_invite();
