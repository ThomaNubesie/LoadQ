-- Say why the lot-presence check failed.
--
-- The gate (2026-12-09) refuses a join unless the driver's phone placed him at
-- the lot in the last 10 minutes. Its message only mentioned the admin rule, so
-- a driver standing in the lot read it as "you are not allowed" rather than
-- "your phone has not reported a position" — and had no idea what to do.
-- Rodrigue hit this on 13 Dec. 51 verified drivers have never sent a position
-- at all, 7 of whom have worked in the last 30 days.
--
-- The rule itself is unchanged. The app side is the real fix (it only reported a
-- position once the driver already held an entry, which he cannot get without
-- one — see queue.tsx / services/queue.ts, same day).
create or replace function public.queue_entries_require_eligible()
returns trigger language plpgsql security definer set search_path = public as $$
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

  -- 2026-12-09 (Thomas: "I should be the only one able to join from anywhere" … "a writer adding is not allowed"):
  -- a driver goes on a line only if he is at that lot — his phone placed him there in the last 10 minutes, or his
  -- latest position (under 10 minutes old) is within 1.5 × the lot's radius — whoever adds him (himself, a writer,
  -- an admin). Only the principal admin may add from anywhere. Not checked: the raffle (it checks the position
  -- itself) and automatic jobs (no auth.uid, returned above).
  if not public.loadq_sheet_is_lead()
     and coalesce(current_setting('loadq.raffle_insert', true), '') <> '1'
     -- 2026-12-11: a brand-new driver (account < 2 h) being onboarded at the lot by a writer has never sent a position
     and not (auth.uid() <> new.driver_id and d.created_at > now() - interval '2 hours')
     and not exists (select 1 from public.loadq_lot_visits v
                      where v.driver_id = new.driver_id and v.zone_id = new.zone_id and v.last_seen_at > now() - interval '10 minutes')
     and not exists (select 1 from public.zones z
                      where z.id = new.zone_id and z.latitude is not null
                        and d.current_lat is not null and d.location_at > now() - interval '10 minutes'
                        and public.loadq__dist_m(d.current_lat, d.current_lng, z.latitude, z.longitude) <= coalesce(z.radius_meters, 300) * 1.5)
  then
    -- Name the actual cause: no position, a stale one, or one too far away.
    raise exception '%',
      case
        when d.location_at is null then
          'Aucune position reçue de ce téléphone. Ouvrez LoadQ au lot et autorisez la localisation, puis réessayez. / This phone has never sent a position. Open LoadQ at the lot with location allowed, then try again.'
        when d.location_at < now() - interval '10 minutes' then
          'Dernière position il y a ' || greatest(1, (extract(epoch from (now() - d.location_at))/60)::int) ||
          ' min — LoadQ doit être ouvert au lot pour confirmer votre présence. / Last position ' ||
          greatest(1, (extract(epoch from (now() - d.location_at))/60)::int) ||
          ' min ago — LoadQ must be open at the lot to confirm you are there.'
        else
          'Votre position ne correspond pas à ce lot. Vous devez y être pour rejoindre la file. / Your position is not at this lot. You must be there to join its line.'
      end || ' Seul l''administrateur principal peut ajouter de partout. / Only the principal admin can add from anywhere.';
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
end $$;
