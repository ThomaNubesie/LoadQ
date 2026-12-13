-- Raffle Sun 2026-12-13 at Universal Grocery (Thomas: "sylvio1 symplice3 harold2 paul bahati5"). Given only at the draw
-- after the code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-13', 'e5be41a1-24bb-4816-9436-cbb7ad90aa82', 1, 'Sylvio Demba'),
  ('ottawa-universal-grocery', '2026-12-13', '5bac3e96-f3c5-4fb5-81a6-1b1b5e9c1f8a', 2, 'Harold F'),
  ('ottawa-universal-grocery', '2026-12-13', '39f791dc-c577-4eea-84ec-85239e022204', 3, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-13', 'bbe64577-572e-4b66-bf9e-85ca37d21b66', 5, 'Paul Bahati')
on conflict do nothing;
