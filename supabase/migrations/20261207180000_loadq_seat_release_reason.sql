-- Tell the client why their seat was released.
--
-- loadq_seat_release() already took a p_reason, but every call passed the same
-- literal ("libérée sur la feuille") and it only ever reached loadq_list_log —
-- the passenger was told nothing at all. So the cause has to be chosen, stored,
-- and sent.
--
-- Reasons are a table, like loadq_pause_reason, rather than free text: whatever
-- a writer types at 6am in a hurry would otherwise go straight to a customer.

create table if not exists public.loadq_seat_release_reason (
  code      text primary key,
  label_fr  text not null,          -- what the writer picks on the tablet
  label_en  text not null,
  sms_fr    text not null,          -- the sentence the client receives
  sms_en    text not null,
  sort      int  not null default 100,
  active    boolean not null default true
);

insert into public.loadq_seat_release_reason (code, label_fr, label_en, sms_fr, sms_en, sort) values
  ('no_show',     'Client absent au départ',   'Passenger not there at departure',
   'vous n''étiez pas au point de départ à l''heure du départ',
   'you were not at the pickup point at departure time', 10),
  ('car_left',    'La voiture est partie',     'The car departed',
   'la voiture est partie avant que votre place soit confirmée',
   'the car departed before your seat was confirmed', 20),
  ('moved_car',   'Place déplacée (autre voiture)', 'Moved to another car',
   'votre place a été déplacée dans une autre voiture',
   'your seat was moved to another car', 30),
  ('client_ask',  'À la demande du client',    'At the passenger''s request',
   'vous nous avez demandé d''annuler cette place',
   'you asked us to cancel this seat', 40),
  ('unpaid',      'Non payée',                 'Not paid',
   'la place n''a pas été payée avant le départ',
   'the seat was not paid before departure', 50),
  ('duplicate',   'Réservation en double',     'Duplicate booking',
   'cette place était une réservation en double',
   'this seat was a duplicate booking', 60),
  ('error',       'Erreur de saisie',          'Entered in error',
   'cette place avait été inscrite par erreur',
   'this seat had been entered by mistake', 70)
on conflict (code) do nothing;

alter table public.loadq_seats
  add column if not exists released_reason  text,
  add column if not exists release_sms_at   timestamptz,
  add column if not exists release_sms_error text;

-- The text itself. Bilingual in one message: these go to passengers whose
-- language we do not record, and an MMS to a Canadian number can fail silently,
-- so everything that matters is in the body.
create or replace function public.loadq_seat_release_text(p_seat uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare s public.loadq_seats; r public.loadq_seat_release_reason; v_why_fr text; v_why_en text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return null; end if;
  select * into r from public.loadq_seat_release_reason where code = s.released_reason;
  v_why_fr := coalesce(r.sms_fr, 'votre place a été libérée');
  v_why_en := coalesce(r.sms_en, 'your seat was released');
  return
    'LoadQ — ' || coalesce(nullif(btrim(s.passenger_name),'') || ', ', '')
    || 'votre place (' || coalesce(s.reference,'—') || ') a été libérée : ' || v_why_fr || '. '
    || 'Vous n''êtes pas facturé. Pour repartir, réservez de nouveau dans l''application.'
    || E'\n\n'
    || 'Your seat (' || coalesce(s.reference,'—') || ') was released: ' || v_why_en || '. '
    || 'You have not been charged. To travel, book again in the app.'
    || E'\n- Concord Express Co Inc.';
end $$;

-- Sends it, once, and never for a seat released long ago.
create or replace function public.loadq__send_release_sms(p_seat uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare s public.loadq_seats; v_key text; v_body text; v_to text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null or s.release_sms_at is not null then return false; end if;
  if lower(coalesce(public.loadq_setting('seat_release_sms'), 'false')) <> 'true' then return false; end if;
  v_to := nullif(right(regexp_replace(coalesce(s.passenger_phone,''), '\D', '', 'g'), 10), '');
  if v_to is null or length(v_to) < 10 then
    update public.loadq_seats set release_sms_error = 'no_phone' where id = p_seat;
    return false;
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'edge_service_key';
  v_body := public.loadq_seat_release_text(p_seat);
  if v_key is null or v_body is null then return false; end if;
  perform net.http_post(
    url := 'https://kzjptcpjpwlxfofzhyku.supabase.co/functions/v1/loadq-send-sms',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body := jsonb_build_object('to', v_to, 'kind', 'seat_released',
                               'reference', s.reference, 'body', v_body),
    timeout_milliseconds := 60000);
  update public.loadq_seats set release_sms_at = now(), release_sms_error = null where id = p_seat;
  return true;
end $$;

create or replace function public.loadq_seat_release(p_seat uuid, p_reason text default null)
returns json language plpgsql security definer set search_path = public as $$
declare s public.loadq_seats; v_code text; v_sent boolean := false;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  -- A paid seat is money received; releasing it is a refund decision, not a tap on a tablet.
  if s.status = 'paid' then
    return json_build_object('ok', false, 'error', 'seat_is_paid',
      'detail', 'Refund it before releasing — the passenger has already paid LoadQ.'); end if;

  -- A known code gets a proper sentence; anything else (including the old
  -- "libérée sur la feuille") still releases the seat, and the client is told
  -- plainly that it was released without the raw note being quoted at them.
  select code into v_code from public.loadq_seat_release_reason
   where code = btrim(lower(coalesce(p_reason,''))) and active;

  update public.loadq_seats
     set status='released', released_at=now(), released_reason=v_code, updated_at=now()
   where id = p_seat;

  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_release', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, s.reference, coalesce(v_code, p_reason)))
     from public.queue_entries qe where qe.id = s.entry_id;

  v_sent := public.loadq__send_release_sms(p_seat);
  return json_build_object('ok', true, 'reason', v_code, 'texted', v_sent,
    'preview', public.loadq_seat_release_text(p_seat));
end $$;

-- The writer's picker reads this.
create or replace function public.loadq_seat_release_reasons()
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('code',code,'label_fr',label_fr,'label_en',label_en)
                           order by sort), '[]'::json)
  from public.loadq_seat_release_reason where active;
$$;
grant execute on function public.loadq_seat_release_reasons() to authenticated;

-- Off until the wording is approved; flip with loadq_admin_set_setting.
insert into public.loadq_settings (key, value) values ('seat_release_sms', 'false')
on conflict (key) do nothing;
