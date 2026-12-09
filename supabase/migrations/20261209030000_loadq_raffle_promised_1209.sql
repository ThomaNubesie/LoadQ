-- Raffle Wed 2026-12-09 at Universal Grocery (Thomas: "if leo rodrigue harold are on the lot today put them within 1 to 5").
-- Given only at the draw after the code, and only if registered at the lot before the seal (06:10); otherwise the
-- number goes back into the hat. Thomas keeps #4; #5 stays in the hat.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-09', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 1, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-09', '34c9c531-9d09-466b-a460-9f6d828cb0dc', 2, 'Parfait Rodrigue Ngom Djob'),
  ('ottawa-universal-grocery', '2026-12-09', '5bac3e96-f3c5-4fb5-81a6-1b1b5e9c1f8a', 3, 'Harold F')
on conflict do nothing;
