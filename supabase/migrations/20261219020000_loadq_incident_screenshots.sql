-- Screenshots of the driver's Amigo / Poparide account attached to an incident (Thomas, 2026-12-19): media kind 'screenshot'
-- (label = Amigo | Poparide | Autre), shown in full in the emailed report.
alter table public.loadq_incident_media drop constraint if exists loadq_incident_media_kind_check;
alter table public.loadq_incident_media add constraint loadq_incident_media_kind_check check (kind in ('photo','video','screenshot'));
CREATE OR REPLACE FUNCTION public.loadq_incident_media_add(p_incident uuid, p_kind text, p_path text, p_label text DEFAULT NULL::text, p_bytes bigint DEFAULT NULL::bigint, p_mime text DEFAULT NULL::text, p_taken_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_id uuid; v_n int;
begin
  select zone_id into v_zone from public.loadq_incidents where id = p_incident;
  if v_zone is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  if p_kind not in ('photo','video','screenshot') then
    return jsonb_build_object('ok',false,'error','bad_kind'); end if;

  insert into public.loadq_incident_media (incident_id, kind, path, label, bytes, mime, taken_at, added_by)
  values (p_incident, p_kind, p_path, p_label, p_bytes, p_mime, coalesce(p_taken_at, now()), auth.uid())
  returning id into v_id;

  select count(*) into v_n from public.loadq_incident_media where incident_id = p_incident;
  return jsonb_build_object('ok',true,'id',v_id,'count',v_n);
end $function$

;
