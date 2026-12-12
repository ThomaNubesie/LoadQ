-- Raffle Sat 2026-12-12 at Universal Grocery (Thomas: "leo1 symplice3 marius2 dolly5"). Given only at the draw after the
-- code, and only if registered at the lot before the seal (06:10); otherwise the number goes back into the hat.
-- Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-12', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 1, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-12', 'b874221c-d23b-4f60-96c5-0887a95e9e09', 2, 'Marius Talom Serge'),
  ('ottawa-universal-grocery', '2026-12-12', '39f791dc-c577-4eea-84ec-85239e022204', 3, 'Symplice Mekam'),
  ('ottawa-universal-grocery', '2026-12-12', '5f2f8dd4-af05-42a4-bece-1e463c129f5a', 5, 'Dolly Kilimba')
on conflict do nothing;
