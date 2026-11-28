-- loadq_pickup_receipt: returned the pickup address, driver and contact phone for ANY request
-- uuid (audit 2026-11-27). Now: account pickups only to that rider / an admin / the server;
-- contact_phone no longer returned (nothing reads it). Guest pickups unchanged (uuid = bearer).
CREATE OR REPLACE FUNCTION public.loadq_pickup_receipt(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q record; drv text; car text; hstnum text;
begin
  select * into q from public.loadq_pickup_requests where id = p_request;
  if q.id is null then return jsonb_build_object('error','not_found'); end if;
  -- A pickup made from an account is that rider's (or an admin's / the server's) to read.
  -- Guest pickups (no passenger_id) stay readable by whoever holds the request uuid.
  if q.passenger_id is not null
     and auth.uid() is distinct from q.passenger_id
     and coalesce(auth.role(), '') <> 'service_role'
     and not coalesce((select d.is_admin from public.drivers d where d.id = auth.uid()), false) then
    return jsonb_build_object('error','not_found');
  end if;
  select value into hstnum from public.loadq_settings where key='loadq_hst_number';
  select d.full_name,
         trim(coalesce(v.color,'')||' '||coalesce(v.make,'')||' '||coalesce(v.model,''))
    into drv, car
  from public.loadq_pickup_runs r
  join public.drivers d on d.id=r.driver_id
  left join public.vehicles v on v.id=r.vehicle_id
  where r.id = q.run_id;
  return jsonb_build_object(
    'request_id', q.id, 'code', q.pay_ref, 'service', 'Feeder pickup',
    'pickup', q.pickup_address, 'destination', q.destination_region,
    'driver', drv, 'car', car,
    'fee_cents', q.fee_cents, 'tax_cents', q.tax_cents, 'total_cents', q.total_cents,
    'paid', q.paid_at is not null, 'paid_at', q.paid_at,
    'payment', 'Interac e-Transfer', 'hst_number', coalesce(hstnum,'HST/GST # pending')
  );
end $function$;
