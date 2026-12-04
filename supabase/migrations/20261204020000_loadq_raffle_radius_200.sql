-- Thomas, 2026-12-04: "the code is given at the lot. lets make it 200m" — UG raffle lot radius
-- 70 m -> 200 m (registration and draw). Readings from farther away are still refused.
update public.loadq_raffle_config set geofence_radius_m = 200, updated_at = now() where zone_id = 'ottawa-universal-grocery';
insert into public.loadq_raffle_audit (round_id, actor_id, action, detail)
values (null, null, 'set_radius', jsonb_build_object('zone','ottawa-universal-grocery','radius_m',200,'by','Thomas via Claude'));
