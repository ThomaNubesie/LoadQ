-- Give the client somewhere to go. "Book again in the app" is no use to someone
-- who does not have it — loadq.ca/get/passager serves both stores from one link,
-- the same way the flyer QR codes do.
--
-- Held in loadq_settings so the link can change without a migration, and placed
-- ONCE at the end rather than inside each language: two copies of the same URL
-- in one SMS reads as spam and costs a segment.
insert into public.loadq_settings (key, value)
values ('passenger_app_url', 'https://loadq.ca/get/passager')
on conflict (key) do nothing;

create or replace function public.loadq_seat_release_text(p_seat uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare s public.loadq_seats; r public.loadq_seat_release_reason;
        v_why_fr text; v_why_en text; v_url text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null then return null; end if;
  select * into r from public.loadq_seat_release_reason where code = s.released_reason;
  v_why_fr := coalesce(r.sms_fr, 'votre place a été libérée');
  v_why_en := coalesce(r.sms_en, 'your seat was released');
  v_url    := coalesce(public.loadq_setting('passenger_app_url'), 'https://loadq.ca/get/passager');
  return
    'LoadQ — ' || coalesce(nullif(btrim(s.passenger_name),'') || ', ', '')
    || 'votre place (' || coalesce(s.reference,'—') || ') a été libérée : ' || v_why_fr || '. '
    || 'Vous n''êtes pas facturé. Pour repartir, réservez de nouveau dans l''application.'
    || E'\n\n'
    || 'Your seat (' || coalesce(s.reference,'—') || ') was released: ' || v_why_en || '. '
    || 'You have not been charged. To travel, book again in the app.'
    || E'\n\n' || v_url
    || E'\n- Concord Express Co Inc.';
end $$;
