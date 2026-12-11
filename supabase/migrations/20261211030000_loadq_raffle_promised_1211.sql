-- Raffle Fri 2026-12-11 at Universal Grocery (Thomas: "symplice2 leo5 sylvio6 fabio3 kid1"). Given only at the draw after
-- the code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-11', '9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 1, 'Yannick Kid'),
  ('ottawa-universal-grocery', '2026-12-11', '39f791dc-c577-4eea-84ec-85239e022204', 2, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-11', '5cf34101-6e7d-42fc-afcd-415cbdcf5631', 3, 'Fabio Tiem'),
  ('ottawa-universal-grocery', '2026-12-11', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 5, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-11', 'e5be41a1-24bb-4816-9436-cbb7ad90aa82', 6, 'Sylvio Demba')
on conflict do nothing;
