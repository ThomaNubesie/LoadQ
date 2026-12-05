-- Let a driver see their own urgence allowance.
--
-- loadq_urgence_allowance() is gated behind loadq_urgence_check(), which requires
-- an urgence granter or a list writer — so the driver whose allowance it is could
-- not read it. The tablet shows "limite atteinte"; the driver saw nothing.
--
-- loadq_urgence_me() already exists and the tablet reads `can_grant` off it, so
-- that key stays exactly where it is; this only adds the caller's own numbers.
create or replace function public.loadq_urgence_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('can_grant', public.loadq_can_grant_urgence())
      || coalesce(public.loadq_urgence_allowance(auth.uid()), '{}'::jsonb)
      || jsonb_build_object(
           -- urgences still available = the tighter of the two limits
           'left', case when auth.uid() is null then null else greatest(0, least(
             1 - coalesce((public.loadq_urgence_allowance(auth.uid())->>'week_used')::int, 0),
             2 - coalesce((public.loadq_urgence_allowance(auth.uid())->>'month_used')::int, 0)
           )) end,
           -- is the line I'm on right now an urgence?
           'active', exists(select 1 from public.queue_entries q
                             where q.driver_id = auth.uid()
                               and q.status <> 'ended'
                               and q.urgence_id is not null));
$$;

grant execute on function public.loadq_urgence_me() to authenticated;
