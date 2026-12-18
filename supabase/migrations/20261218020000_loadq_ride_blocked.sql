-- Thomas, 2026-12-18: « remove the trip from Djibrine, put it on the board, prevent him from taking it again ».
-- loadq_ride_blocked: a driver who may not take a given trip (it is hidden from his board and his claim is refused).
create table if not exists public.loadq_ride_blocked (
  request_id uuid not null references public.loadq_ride_requests(id) on delete cascade,
  driver_id  uuid not null references public.drivers(id) on delete cascade,
  created_at timestamptz not null default now(),
  note text,
  primary key (request_id, driver_id)
);
alter table public.loadq_ride_blocked enable row level security;
revoke all on public.loadq_ride_blocked from anon, authenticated;

CREATE OR REPLACE FUNCTION public.loadq_scheduled_claim(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_driver uuid := auth.uid(); v_ok boolean;
begin
  if not exists (select 1 from public.drivers where id=v_driver) then
    return jsonb_build_object('ok', false, 'error', 'not_a_driver');
  end if;
  if not exists (select 1 from public.drivers where id=v_driver and verified is true and coalesce(blocked,false)=false) then
    return jsonb_build_object('ok', false, 'error', 'not_verified');
  end if;
  -- 2026-12-18: a driver removed from a trip by the principal admin cannot take it again
  if exists (select 1 from public.loadq_ride_blocked b where b.request_id = p_request and b.driver_id = v_driver) then
    return jsonb_build_object('ok', false, 'error', 'blocked_for_this_trip');
  end if;
  update public.loadq_ride_requests
     set driver_id=v_driver, status='assigned', updated_at=now()
   where id=p_request and kind='scheduled' and driver_id is null and payment_status='paid'
     and status not in ('cancelled','expired','completed')
   returning true into v_ok;
  if v_ok is null then return jsonb_build_object('ok', false, 'error', 'already_taken'); end if;
  perform public._loadq_notify_scheduled(p_request, 'assigned');
  perform public._loadq_notify_driver_ride(v_driver);
  return jsonb_build_object('ok', true, 'request_id', p_request);
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_scheduled_open()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', r.id, 'scheduled_date', r.scheduled_date, 'seats', r.seats, 'time_block', r.time_block,
    'pickup_time', r.pickup_time, 'ride_type', r.ride_type,
    'origin', r.origin_address, 'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
    'dropoff', r.dest_address, 'dest_region', r.dest_region, 'fare_cents', coalesce(r.driver_payout_cents, r.fare_cents)
  ) order by r.scheduled_date), '[]'::jsonb)
  from public.loadq_ride_requests r
  where r.kind='scheduled' and r.driver_id is null and r.payment_status='paid'
    and r.status not in ('cancelled','expired','completed') and r.scheduled_date >= current_date
    and not exists (select 1 from public.loadq_ride_blocked b where b.request_id = r.id and b.driver_id = auth.uid());
$function$;

-- Cynthia Shyngera's trip of 2026-12-18: off Adoum Abdou Djibrine, back on the board, and he cannot take it again
insert into public.loadq_ride_blocked (request_id, driver_id, note)
select '6226dfe2-1166-4bfc-a8f2-cd88553a68a7', id, 'retiré par Thomas le 2026-12-18' from public.drivers where full_name = 'Adoum Abdou Djibrine'
on conflict do nothing;
update public.loadq_ride_requests set driver_id = null, status = 'paid', updated_at = now()
 where id = '6226dfe2-1166-4bfc-a8f2-cd88553a68a7' and status = 'assigned';
