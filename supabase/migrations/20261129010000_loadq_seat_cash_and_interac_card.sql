-- Seats: cash collected by the writer, and the data behind the Interac MMS card (2026-11-29).
--   Thomas: cash is allowed, the WRITER collects it and hands it over; LoadQ still pays the
--   driver for that seat exactly like an Interac seat (loadq_close_departure already counts
--   every paid seat). Each cash seat records who collected it, so every writer has a cash total.

alter table public.loadq_seats drop constraint if exists loadq_seats_method_check;
alter table public.loadq_seats add constraint loadq_seats_method_check
  check (method = any (array['card'::text, 'interac'::text, 'cash'::text]));
alter table public.loadq_seats add column if not exists collected_by uuid references public.drivers(id) on delete set null;

create or replace function public.loadq_seat_mark_paid(p_seat uuid, p_method text default 'interac', p_reference text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s public.loadq_seats; v_m text := lower(btrim(coalesce(p_method,'')));
begin
  select * into s from loadq_seats where id = p_seat;
  if s.id is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if not public.loadq_seat_may_manage(s.entry_id) then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  if v_m not in ('card','interac','cash') then
    return json_build_object('ok', false, 'error', 'bad_method'); end if;
  -- Cash is taken by a list writer at the lot, never by the driver.
  if v_m = 'cash' and not public.loadq_can_write_list(null) then
    return json_build_object('ok', false, 'error', 'cash_writer_only'); end if;
  if s.status = 'paid' then
    return json_build_object('ok', true, 'already', true); end if;

  update loadq_seats
     set status = 'paid', method = v_m, paid_at = now(),
         reference = coalesce(nullif(btrim(coalesce(p_reference,'')),''), reference),
         collected_by = case when v_m = 'cash' then auth.uid() else collected_by end,
         updated_at = now()
   where id = p_seat;
  perform public.loadq_log(qe.zone_id, qe.destination_region, 'seat_paid', qe.driver_id, null, null, null, s.seat_no, false,
           concat_ws(' · ', s.passenger_name, v_m, (s.fare_cents / 100.0)::numeric(10,2)::text || ' $',
                     coalesce(nullif(btrim(coalesce(p_reference,'')),''), s.reference)))
     from public.queue_entries qe where qe.id = s.entry_id;
  return json_build_object('ok', true, 'seat_no', s.seat_no);
end $function$;

-- Cash a writer has collected: today (to hand over) and the last 30 days, with each seat.
create or replace function public.loadq_writer_cash(p_writer uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare w uuid := coalesce(p_writer, auth.uid()); today date := (now() at time zone 'America/Toronto')::date;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'sign_in'); end if;
  if w <> auth.uid() and not public.loadq_sheet_is_lead() then return jsonb_build_object('ok', false, 'error', 'lead_only'); end if;
  return jsonb_build_object('ok', true,
    'today_cents', coalesce((select sum(fare_cents) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today), 0),
    'today_count', (select count(*) from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                              and (paid_at at time zone 'America/Toronto')::date = today),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'cents', c, 'count', n) order by d desc)
                        from (select (paid_at at time zone 'America/Toronto')::date d, sum(fare_cents) c, count(*) n
                                from public.loadq_seats where collected_by = w and method = 'cash' and status = 'paid'
                                 and paid_at > now() - interval '30 days' group by 1) x), '[]'::jsonb));
end $$;
revoke all on function public.loadq_writer_cash(uuid) from public, anon;
grant execute on function public.loadq_writer_cash(uuid) to authenticated;

-- Everything the passenger's Interac card and text need. Service role only (the card endpoint
-- and the sender run with it; the sender checks the caller is a writer first).
create or replace function public.loadq_seat_card(p_seat uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'seat_id', s.id, 'seat_no', s.seat_no, 'status', s.status, 'reference', s.reference,
    'fare_cents', s.fare_cents, 'passenger', s.passenger_name, 'phone', s.passenger_phone,
    'driver', d.full_name, 'make', v.make, 'model', v.model, 'color', v.color, 'plate', v.plate,
    'origin', initcap(split_part(qe.zone_id, '-', 1)),
    'destination', coalesce(ds.name, initcap(qe.destination_region)))
  from public.loadq_seats s
  join public.queue_entries qe on qe.id = s.entry_id
  join public.drivers d on d.id = qe.driver_id
  left join public.vehicles v on v.id = qe.vehicle_id
  left join public.destinations ds on ds.code = qe.destination_region
  where s.id = p_seat;
$$;
revoke all on function public.loadq_seat_card(uuid) from public, anon, authenticated;
grant execute on function public.loadq_seat_card(uuid) to service_role;
