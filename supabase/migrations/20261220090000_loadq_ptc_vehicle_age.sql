-- PTC licence (City of Ottawa): a PTC vehicle may be no more than 10 model years old (not counting the current year).
-- Thomas 2026-12-20: grace period — drivers are warned now and older vehicles are refused on a line from
-- loadq_settings.vehicle_age_enforce_from (30 days: 2027-01-19). Until then the tablet flags them.
insert into public.loadq_settings (key, value) values ('vehicle_age_enforce_from', '2027-01-19')
on conflict (key) do update set value = excluded.value;

create or replace function public.loadq__vehicle_too_old(p_year integer) returns boolean
language sql stable as $$
  select p_year is not null and p_year < extract(year from (now() at time zone 'America/Toronto'))::int - 10
$$;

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

  -- 2026-12-20 PTC licence: vehicle no more than 10 model years old, enforced from the grace date (everyone, writers too).
  if now() >= coalesce(nullif(public.loadq_setting('vehicle_age_enforce_from'), '')::date, 'infinity'::date)
     and exists (select 1 from public.vehicles vv where vv.id = new.vehicle_id and public.loadq__vehicle_too_old(vv.year)) then
    raise exception 'Véhicule de plus de 10 ans : il ne peut plus servir pour LoadQ (règle du permis de la Ville d''Ottawa). Ajoutez un véhicule plus récent dans votre profil. / Vehicle older than 10 model years: it can no longer be used for LoadQ (City of Ottawa licence rule). Add a newer vehicle in your profile.';
  end if;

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
end $function$;

CREATE OR REPLACE FUNCTION public.loadq_sheet(p_zone text, p_dest text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x order by pos), '[]'::jsonb) from (
    select (case when qe.position <= 0 and qe.urgence_id is not null then qe.position - 200000   -- 2026-12-20 (Thomas): U1, U2 on top
                 when qe.status = 'loading' then -100000 else qe.position end) as pos,   -- then the loading car, then 1, 2…
      jsonb_build_object(
        'entry_id', qe.id, 'position', qe.position, 'status', qe.status,
        'driver_id', d.id, 'name', d.full_name,
        'verified', coalesce(d.verified,false), 'subscription', d.subscription_status,
        'vehicle_id', v.id, 'make', v.make, 'model', v.model, 'color', v.color,
        'seats', v.seats, 'plate', v.plate,
        -- what the app calls capacity: passenger seats, driver excluded
        'capacity', greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0) - 1, 0),
        'urgence', qe.urgence_id is not null,
        'urgence_hold', coalesce(qe.urgence_hold, false), 'urgence_start_at', qe.urgence_start_at,
        'loading_pinned', coalesce(qe.loading_pinned, false),
        'vehicle_too_old', public.loadq__vehicle_too_old(v.year), 'vehicle_year', v.year,
        'car', case when v.id is null then null else concat_ws(' ', v.make, v.model) end,
        'placeholder_plate', coalesce(v.plate,'') like '%-TEMP' or coalesce(v.plate,'') = 'HHHHH',
        'seats_boarded', coalesce(qe.seats_boarded,0),
        'seats_locked', coalesce(qe.seats_locked,0),
        'seat_states', public.loadq_seat_map(qe.seat_states, qe.seats_boarded,
                                             qe.seats_locked, greatest(coalesce(public.loadq_cap_seats(v.seats, qe.seat_cap),0)-1,0)),
        -- Confirmed claims in confirmation order — the same order the app maps
        -- them onto locked seats — so the tablet can name who reserved.
        'reserved_by', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'claim_id', sc.id, 'passenger_id', p.id, 'name', p.full_name,
                   'phone', p.phone, 'confirmed_at', sc.confirmed_at)
                 order by sc.confirmed_at)
          from public.seat_claims sc
          left join public.passengers p on p.id = sc.passenger_id
          where sc.queue_entry_id = qe.id and sc.status = 'confirmed'), '[]'::jsonb),
        'claims_pending', (
          select count(*) from public.seat_claims sc
          where sc.queue_entry_id = qe.id and sc.status = 'pending'),
        'load_start_at', qe.load_start_at, 'load_deadline', qe.load_deadline,
        'joined_at', qe.joined_at,
        'paused_at', qe.paused_at, 'pause_until', qe.pause_until, 'pause_reason', qe.pause_reason,
        'pause_label_fr', (select r.label_fr from public.loadq_pause_reason r where r.code = qe.pause_reason),
        'paused_by_name', (select w.full_name from public.drivers w where w.id = qe.paused_by),
        'overdue', qe.pause_until is not null and qe.pause_until < now(),
        'added_by', qe.added_by,
        'added_by_name', (select w.full_name from public.drivers w where w.id = qe.added_by),
        'self_joined', qe.added_by is null,
        'return_zone', (select z.zone_id from public.loadq_return_zone z where z.driver_id = d.id)
      ) as x
    from public.queue_entries qe
    join public.drivers d on d.id = qe.driver_id
    left join public.vehicles v on v.id = qe.vehicle_id
    where qe.zone_id = p_zone
      and coalesce(qe.destination_region,'') = coalesce(p_dest,'')
      and qe.status <> 'ended'
  ) s;
$function$;

