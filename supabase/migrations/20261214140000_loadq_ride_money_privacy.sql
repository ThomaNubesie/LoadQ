-- Neither side sees the breakdown (Thomas, 2026-12-14).
--
-- The passenger pays 96.51, the company pays the driver 75.34 out of it. RLS on
-- loadq_ride_requests is row-level — ride_req_sel lets each party read the row —
-- so once driver_payout_cents landed on it, both could read the whole split:
-- Cynthia could read 75.34 and Dolly could read 96.51 straight from the table.
-- The RPCs were clean; the table was not.
--
-- Column privileges are the only way to close this, since a policy cannot hide a
-- column. SECURITY DEFINER functions run as the owner, so every RPC keeps working.

-- The payout: nothing in any app reads this column, so it can be sealed at once.
revoke select (driver_payout_cents) on public.loadq_ride_requests from authenticated, anon;

-- The passenger's price is still read directly by the admin user screen
-- (admin-user.tsx selects fare_cents). Give it an RPC so the column can be sealed
-- in turn, once that app change has shipped — see 20261214150000, deliberately
-- left unapplied until then.
create or replace function public.loadq_admin_passenger_rides(p_passenger uuid, p_limit integer default 20)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', r.id, 'status', r.status,
      'origin_address', r.origin_address, 'dest_address', r.dest_address,
      'fare_cents', r.fare_cents,
      'scheduled_date', r.scheduled_date, 'created_at', r.created_at) as x
    from public.loadq_ride_requests r
    where public.loadq_is_admin()
      and r.passenger_id = p_passenger
      and r.status in ('completed','picked_up','arrived','en_route','assigned','paid')
    order by r.created_at desc
    limit greatest(1, least(coalesce(p_limit,20), 100))) y;
$$;
grant execute on function public.loadq_admin_passenger_rides(uuid,integer) to authenticated;
