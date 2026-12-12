-- Driver push notifications, bilingual FR / EN (wording approved by Thomas 2026-12-11):
-- (1) document approved / rejected — names of all 7 document types; (2) a client's review → « Nouvel avis ★★★★☆ » with the
-- trip date and the comment, never the client's name (same as « Mes avis »).
CREATE OR REPLACE FUNCTION public.loadq_admin_doc_review(p_doc_id uuid, p_decision text, p_notes text DEFAULT NULL::text, p_expires_on date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); dv uuid; dt text; verified boolean; label text; ttl text; msg text; lfr text; len text; masc boolean;
begin
  if not coalesce(public.loadq_is_admin(), false) then raise exception 'forbidden'; end if;
  if p_decision not in ('approved','rejected') then raise exception 'decision must be approved or rejected'; end if;
  update public.loadq_driver_documents
    set status = p_decision, review_notes = p_notes, reviewed_by = uid, reviewed_at = now(),
        expires_on = coalesce(p_expires_on, expires_on)
    where id = p_doc_id
    returning driver_id, doc_type into dv, dt;
  if dv is null then raise exception 'document not found'; end if;
  verified := public.loadq_recompute_driver_verified(dv);

  -- Bilingual, approved by Thomas 2026-12-11. Names from loadq_doc_kinds; French gender per document.
  select lower(left(label_fr,1)) || substr(label_fr,2),
         case when dt in ('drivers_license','insurance','registration','charges_declaration') then lower(left(label_en,1)) || substr(label_en,2) else label_en end
    into lfr, len from public.loadq_doc_kinds where doc_type = dt;
  lfr := coalesce(lfr, 'document'); len := coalesce(len, 'document');
  masc := dt in ('drivers_license','driving_record','safety_certificate') or lfr = 'document';
  if p_decision = 'approved' then
    if verified then
      ttl := 'Vous êtes vérifié ✓ / You''re verified ✓';
      msg := 'Votre ' || lfr || ' est approuvé' || case when masc then '' else 'e' end || ' : vous êtes vérifié et prêt à rouler. / Your ' || len || ' was approved: you''re verified and ready to drive.';
    else
      ttl := 'Document approuvé ✓ / Document approved ✓';
      msg := 'Votre ' || lfr || ' est approuvé' || case when masc then '' else 'e' end || '. Envoyez les documents restants pour être vérifié. / Your ' || len || ' was approved. Send your remaining documents to get verified.';
    end if;
  else
    ttl := 'Action requise / Action needed';
    msg := 'Votre ' || lfr || ' n''est pas approuvé' || case when masc then '' else 'e' end || coalesce(' : ' || nullif(btrim(p_notes), ''), '')
        || '. Renvoyez-' || case when masc then 'le' else 'la' end || ' dans l''app. / Your ' || len || ' was not approved'
        || coalesce(': ' || nullif(btrim(p_notes), ''), '') || '. Please re-upload it in the app.';
  end if;
  perform public.loadq_push_driver(dv, ttl, msg,
    jsonb_build_object('type','doc_review','doc_type',dt,'decision',p_decision,'verified',verified));

  return jsonb_build_object('doc_id', p_doc_id, 'driver_id', dv, 'decision', p_decision, 'driver_verified', verified);
end $function$;

create or replace function public.loadq_push_new_review()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_drv uuid; v_stars int; v_text text; v_day timestamptz; v_star text; v_fr text; v_en text;
begin
  if TG_TABLE_NAME = 'loadq_reviews' then
    if NEW.ratee_role <> 'driver' or NEW.rater_role <> 'passenger' then return NEW; end if;
    if TG_OP = 'UPDATE' then return NEW; end if;
    v_drv := NEW.ratee_id; v_stars := NEW.stars; v_text := NEW.review_text;
    v_day := coalesce((select t.departed_at from public.loadq_seat_trips t where NEW.trip_kind = 'seat' and (t.id = NEW.trip_ref or t.seat_id = NEW.trip_ref) limit 1), NEW.created_at);
  else
    if TG_OP = 'UPDATE' then return NEW; end if;
    v_drv := NEW.driver_id; v_stars := NEW.stars; v_text := NEW.note; v_day := NEW.created_at;
  end if;
  if v_drv is null or v_stars is null then return NEW; end if;
  v_star := repeat('★', v_stars) || repeat('☆', 5 - v_stars);
  v_text := nullif(btrim(coalesce(v_text, '')), '');
  if length(v_text) > 120 then v_text := left(v_text, 117) || '…'; end if;
  v_fr := 'Trajet du ' || to_char(v_day at time zone 'America/Toronto', 'FMDD') || ' ' ||
          (array['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'])[extract(month from v_day at time zone 'America/Toronto')::int];
  v_en := 'Trip of ' || to_char(v_day at time zone 'America/Toronto', 'FMMon FMDD');
  perform public.loadq_push_driver(v_drv, 'Nouvel avis ' || v_star || ' / New review ' || v_star,
    v_fr || coalesce(' : "' || v_text || '"', '') || ' — voir Mes avis. / ' || v_en || coalesce(': "' || v_text || '"', '') || ' — see My reviews.',
    jsonb_build_object('type', 'new_review', 'stars', v_stars));
  return NEW;
exception when others then return NEW;   -- a push never blocks a review
end $$;
revoke all on function public.loadq_push_new_review() from public, anon, authenticated;

drop trigger if exists loadq_push_new_review_trg on public.loadq_reviews;
create trigger loadq_push_new_review_trg after insert on public.loadq_reviews for each row execute function public.loadq_push_new_review();
drop trigger if exists loadq_push_new_review_trg on public.driver_ratings;
create trigger loadq_push_new_review_trg after insert on public.driver_ratings for each row execute function public.loadq_push_new_review();
