-- Raffle Thu 2026-12-10 at Universal Grocery (Thomas: "leo1 symplice5 marius2 dolly3 kid7"). Given only at the draw after
-- the code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-10', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 1, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-10', 'b874221c-d23b-4f60-96c5-0887a95e9e09', 2, 'Marius Talom Serge'),
  ('ottawa-universal-grocery', '2026-12-10', '5f2f8dd4-af05-42a4-bece-1e463c129f5a', 3, 'Dolly Kilimba'),
  ('ottawa-universal-grocery', '2026-12-10', '39f791dc-c577-4eea-84ec-85239e022204', 5, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-10', '9d6706d3-601e-4f9c-99c9-7d27e510bb4f', 7, 'Yannick Kid')
on conflict do nothing;
