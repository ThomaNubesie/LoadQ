-- Take the two money columns off the table grant.
--
-- ride_req_sel is row-level: each party can read the row, so each could read the
-- other's number — Cynthia 75.34, Dolly 96.51 (tested as each role; note that a
-- privilege test needs SET ROLE, since set_config('role',…) does not change it).
-- A policy cannot hide a column, and column grants are additive, so the table-wide
-- SELECT has to be replaced by an explicit list.
--
-- Everything the apps read goes through SECURITY DEFINER functions, which run as
-- the owner and are unaffected: the passenger's own fare still reaches her, the
-- driver's payout still reaches them, and neither sees the other's. The last
-- direct reader was the admin user screen; it moved to loadq_admin_passenger_rides
-- and that change shipped in the 2026-12-14 update (group 0b66076b) before this.
revoke select on public.loadq_ride_requests from authenticated, anon;

grant select (id, passenger_id, kind, origin_address, origin_lat, origin_lng, dest_region,
  dest_address, dest_lat, dest_lng, pickup_type, pickup_label, pickup_lat, pickup_lng,
  off_route_km, payment_method, payment_status, status, matched_trip_id, driver_id, notes,
  created_at, updated_at, departure_zone_id, pay_ref, stripe_pi_id, driver_lat, driver_lng,
  driver_loc_at, scheduled_date, cancelled_at, cancelled_by, refund_cents, cancel_reason,
  seats, arrived_at, picked_up_at, started_at, completed_at, time_block, ride_type,
  pickup_time, tax_cents, broadcast_at, driver_eta, stall_alerted_at, review_reminder_at)
  on public.loadq_ride_requests to authenticated;

-- anon writes the request at booking time and never needs to read money back.
grant insert, update on public.loadq_ride_requests to anon;
