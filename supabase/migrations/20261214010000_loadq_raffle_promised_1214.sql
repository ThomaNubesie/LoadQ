-- Raffle Mon 2026-12-14 at Universal Grocery (Thomas: "dolly1 prosper2 symplice3 sylvio5 kid 6"). Given only at the draw
-- after the code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-14', '5f2f8dd4-af05-42a4-bece-1e463c129f5a', 1, 'Dolly Kilimba'),
  ('ottawa-universal-grocery', '2026-12-14', '2b445e94-b4fe-4cfe-8879-5c6c922b6b84', 2, 'Prosper Nsabiyumva'),
  ('ottawa-universal-grocery', '2026-12-14', '39f791dc-c577-4eea-84ec-85239e022204', 3, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-14', 'e5be41a1-24bb-4816-9436-cbb7ad90aa82', 5, 'Sylvio Demba'),
  ('ottawa-universal-grocery', '2026-12-14', '9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 6, 'Yannick Kid')
on conflict do nothing;
