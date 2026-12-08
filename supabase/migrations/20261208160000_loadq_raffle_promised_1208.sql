-- Raffle Tue 2026-12-08 at Universal Grocery (Thomas): "leo 3 harold 5 gael 1 jacques 2, if they are not there other
-- people should take those numbers". Given only at the draw after the code; a number whose driver has not
-- registered by the seal (06:10) goes back into the hat for everyone (loadq__raffle_held). Thomas keeps #4.
insert into public.loadq_raffle_promised (zone_id, on_date, driver_id, number, note) values
  ('ottawa-universal-grocery', '2026-12-08', '4978466c-c774-4f40-a897-b4c3f097ab83', 1, 'Jean De Dieu Gaël NIMBESHAHO'),
  ('ottawa-universal-grocery', '2026-12-08', '81f7a066-e777-45b5-ab56-cfd4d648771c', 2, 'Jacques Moukete'),
  ('ottawa-universal-grocery', '2026-12-08', '7e707b88-2ac9-4479-8e31-36ae4b48a658', 3, 'Jospin Leo'),
  ('ottawa-universal-grocery', '2026-12-08', '5bac3e96-f3c5-4fb5-81a6-1b1b5e9c1f8a', 5, 'Harold F')
on conflict do nothing;
