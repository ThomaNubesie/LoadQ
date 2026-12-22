-- 2026-12-22 (Thomas: "why did symplice join the line when he is on urgency? on tablet").
-- Moving a car on the tablet (loadq_list_move → loadq_admin_move → loadq_admin_renumber) renumbered EVERY car 1..n,
-- including the urgence car at -99, so Symplice became a plain #1. Urgence cars (urgence_id set, position below 1) are
-- now left out of the move and of the renumbering, and keep their U slot. Symplice is put back to U1.
CREATE OR REPLACE FUNCTION public.loadq_admin_renumber(p_zone text, p_dest text, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i int; n int; r record;
begin
  if not public.loadq_is_admin() then raise exception 'not authorized'; end if;
  update public.queue_entries set position = position + 1000000
    where zone_id=p_zone and (destination_region is not distinct from p_dest)
      and status in ('waiting','loading','standby')
      and not (urgence_id is not null and position <= 0);   -- 2026-12-22: urgence cars keep their U slot
  n := 0;
  if p_ids is not null then
    for i in 1..array_length(p_ids,1) loop
      update public.queue_entries set position = i where id = p_ids[i] and status in ('waiting','loading','standby');
    end loop;
    n := array_length(p_ids,1);
  end if;
  for r in select id from public.queue_entries
      where zone_id=p_zone and (destination_region is not distinct from p_dest)
        and status in ('waiting','loading','standby') and position >= 1000000
      order by position loop
    n := n+1;
    update public.queue_entries set position = n where id = r.id;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_admin_move(p_entry_id uuid, p_new_pos integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare z text; d text; ids uuid[]; n int; np int;
begin
  if not public.loadq_is_admin() then raise exception 'not authorized'; end if;
  select zone_id, destination_region into z, d from public.queue_entries where id = p_entry_id;
  if z is null then raise exception 'entry not found'; end if;
  select array_agg(id order by position) into ids from public.queue_entries
   where zone_id = z and (destination_region is not distinct from d)
     and status in ('loading','waiting','standby') and id <> p_entry_id
     and not (urgence_id is not null and position <= 0);   -- 2026-12-22: urgence cars stay U1, U2… (not renumbered)
  ids := coalesce(ids, '{}'::uuid[]);
  n := coalesce(array_length(ids, 1), 0);
  np := greatest(1, least(p_new_pos, n + 1));
  ids := ids[1:np-1] || p_entry_id || ids[np:];
  perform public.loadq_admin_renumber(z, d, ids);
  perform public.loadq_sync_loader(z, d);   -- front car becomes the loader; clock starts on the new #1
end; $function$;

update public.queue_entries set position = -99
 where status <> 'ended' and zone_id = 'ottawa-universal-grocery' and destination_region = 'montreal'
   and driver_id = (select id from public.drivers where full_name = 'Symplice Mekam') and urgence_id is not null;
update public.queue_entries set position = position + 1000000
 where status <> 'ended' and zone_id = 'ottawa-universal-grocery' and destination_region = 'montreal' and position > 0;
with r as (select id, row_number() over (order by position) rn from public.queue_entries
            where status <> 'ended' and zone_id = 'ottawa-universal-grocery' and destination_region = 'montreal' and position >= 1000000)
update public.queue_entries q set position = r.rn from r where q.id = r.id;
