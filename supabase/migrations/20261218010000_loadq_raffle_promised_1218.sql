-- Raffle Fri 2026-12-18 at Universal Grocery (Thomas: "simplice1 marius2 prosper3 yanick kid5"). Given only at the draw
-- after the code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-18', '39f791dc-c577-4eea-84ec-85239e022204', 1, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-18', 'b874221c-d23b-4f60-96c5-0887a95e9e09', 2, 'Marius Talom Serge'),
  ('ottawa-universal-grocery', '2026-12-18', '2b445e94-b4fe-4cfe-8879-5c6c922b6b84', 3, 'Prosper Nsabiyumva'),
  ('ottawa-universal-grocery', '2026-12-18', '9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 5, 'Yannick Kid')
on conflict do nothing;
