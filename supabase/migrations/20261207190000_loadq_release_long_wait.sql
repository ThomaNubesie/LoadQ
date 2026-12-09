-- A release can also be a courtesy: the car was not filling, so rather than
-- leave the passenger sitting at the lot we free the seat. None of the first
-- seven reasons fitted that, and all of them read as the passenger's fault.
insert into public.loadq_seat_release_reason (code, label_fr, label_en, sms_fr, sms_en, sort) values
  ('long_wait', 'Pour ne pas la faire attendre', 'So they would not keep waiting',
   'nous ne voulions pas vous faire attendre plus longtemps',
   'we did not want to keep you waiting any longer', 5)
on conflict (code) do nothing;

-- Guard I described but had not written: without it, calling the sender on an
-- old seat would text someone about a seat released days ago. Nothing calls it
-- that way today, which is exactly why it should be impossible later.
create or replace function public.loadq__send_release_sms(p_seat uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare s public.loadq_seats; v_key text; v_body text; v_to text;
begin
  select * into s from public.loadq_seats where id = p_seat;
  if s.id is null or s.release_sms_at is not null then return false; end if;
  if s.released_at is null or s.released_at < now() - interval '12 hours' then return false; end if;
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

-- Vanessa, released today 10:25 from Yannick Lankeu's car, for this reason.
update public.loadq_seats set released_reason = 'long_wait'
 where passenger_name = 'Vanessa' and status = 'released' and released_reason is null
   and released_at > now() - interval '1 day';
