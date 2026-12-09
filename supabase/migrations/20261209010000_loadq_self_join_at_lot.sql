-- Self-join needs to be at the lot, checked by the database (Thomas, 2026-12-09, after Yannick Kid joined UG from
-- Montréal three times on 12-08). Principal admin may join from anywhere.
CREATE OR REPLACE FUNCTION public.queue_entries_require_eligible()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.drivers; v_due timestamptz; v_until timestamptz;
begin
  select * into d from public.drivers where id = new.driver_id;

  -- Absolute, and checked before any caller is trusted. No admin, no list writer, no cron.
  if d.blocked then raise exception 'account is blocked'; end if;

  -- 2026-12-08 (Thomas): once marked « parti » — with or without passengers — the driver may not rejoin
  -- that lot for 8 hours by ANY path: his own app, a writer on the tablet, the raffle. Only the principal
  -- admin can put him back. System/cron inserts (no auth.uid) are not people and pass.
  if auth.uid() is not null and not public.loadq_sheet_is_lead() then
    v_until := public.loadq_parti_until(new.driver_id, new.zone_id);
    if v_until is not null then
      raise exception 'Parti de ce lot : retour possible à % — seul l''administrateur principal peut le remettre avant. / Marked gone from this lot: you can rejoin at %.',
        to_char(v_until at time zone 'America/Toronto', 'HH24:MI'), to_char(v_until at time zone 'America/Toronto', 'HH24:MI');
    end if;
  end if;

  if auth.uid() is null then return new; end if;

  -- 2026-12-09 (Thomas: "why was yannick kid allowed to join even when he was on another lot? I should be the only one
  -- able to join from anywhere"): adding YOURSELF to a line needs you at that lot — your phone placed you there in the
  -- last 10 minutes, or your latest position (under 10 minutes old) is within 1.5 × the lot's radius. Everyone,
  -- writers and admins included. Not: the principal admin; the raffle (it checks the position itself); a writer adding
  -- SOMEONE ELSE; automatic jobs (no auth.uid, returned above).
  if auth.uid() = new.driver_id and not public.loadq_sheet_is_lead()
     and coalesce(current_setting('loadq.raffle_insert', true), '') <> '1'
     and not exists (select 1 from public.loadq_lot_visits v
                      where v.driver_id = new.driver_id and v.zone_id = new.zone_id and v.last_seen_at > now() - interval '10 minutes')
     and not exists (select 1 from public.zones z
                      where z.id = new.zone_id and z.latitude is not null
                        and d.current_lat is not null and d.location_at > now() - interval '10 minutes'
                        and public.loadq__dist_m(d.current_lat, d.current_lng, z.latitude, z.longitude) <= coalesce(z.radius_meters, 300) * 1.5)
  then
    raise exception 'Vous devez être au lot pour rejoindre sa file — ouvrez LoadQ sur place et réessayez dans une minute. / You must be at the lot to join its line — open LoadQ there and try again in a minute.';
  end if;
  if exists (select 1 from public.drivers a where a.id = auth.uid() and a.is_admin) then return new; end if;
  if exists (select 1 from public.loadq_list_writer w where w.driver_id = auth.uid()) then return new; end if;

  if d.id is null then raise exception 'driver profile required to join the queue'; end if;
  if not coalesce(d.verified, false) then raise exception 'account must be verified to join the queue'; end if;

  if public.loadq_undertaking_required_for(new.driver_id)
     and not public.loadq_has_undertaking(new.driver_id) then
    raise exception 'you must accept the operating conditions before joining the queue';
  end if;

  if public.loadq_require_membership()
     and not public.loadq_membership_ok(new.driver_id) then
    v_due := public.loadq_membership_due_at(new.driver_id);
    raise exception 'membership contribution of $% was due on % — pay it to rejoin the queue',
      to_char(public.loadq_membership_fee_cents()/100.0, 'FM999D00'),
      to_char(v_due at time zone 'America/Toronto', 'FMDD Mon YYYY');
  end if;
  return new;
end $function$;
