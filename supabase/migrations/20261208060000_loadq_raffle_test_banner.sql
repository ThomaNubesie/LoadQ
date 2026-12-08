-- Raffle test mode can no longer sit on unnoticed (Thomas, 2026-12-08: "yes add the banner and midnight
-- auto-off"). It was switched on by mistake on 12-06 07:17 and ran Monday's raffle in test mode.
--   * loadq_raffle_test_status(): which lots are in test mode and since when — for the red banner on the
--     tablet (list writers) and in the app (raffle admins). Everyone else gets [].
--   * Every night at midnight (Toronto) test mode is switched off; to test a morning raffle, turn it on
--     again after midnight. Audited as set_test_mode by 'auto-off'.

create or replace function public.loadq_raffle_test_status()
returns json language sql stable security definer set search_path to 'public' as $$
  select case when not (public.loadq_can_write_list(null)
                        or exists (select 1 from public.loadq_raffle_config c where public.loadq_raffle_is_admin(c.zone_id)))
    then '[]'::json else coalesce((
      select json_agg(json_build_object('zone_id', c.zone_id, 'zone', coalesce(z.name, c.zone_id),
               'since', (select max(a.created_at) from public.loadq_raffle_audit a
                          where a.action = 'set_test_mode' and a.detail->>'zone' = c.zone_id and (a.detail->>'test_mode')::boolean),
               'allowed', coalesce(array_length(c.allowed_driver_ids, 1), 0),
               'can_turn_off', public.loadq_raffle_is_lead(c.zone_id)))
        from public.loadq_raffle_config c left join public.zones z on z.id = c.zone_id
       where c.enabled and c.test_mode), '[]'::json) end
$$;
revoke all on function public.loadq_raffle_test_status() from public, anon;
grant execute on function public.loadq_raffle_test_status() to authenticated;

-- Midnight Toronto = 05:00 GMT in winter (01:00 in summer — still before the 05:00 raffle).
select cron.schedule('loadq-raffle-test-auto-off', '0 5 * * *', $$
  with off as (
    update public.loadq_raffle_config set test_mode = false, updated_at = now()
     where test_mode returning zone_id)
  insert into public.loadq_raffle_audit(round_id, actor_id, action, detail)
  select null, null, 'set_test_mode', jsonb_build_object('zone', zone_id, 'test_mode', false, 'by', 'auto-off (midnight)') from off;
$$);
