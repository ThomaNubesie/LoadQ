-- The incident report as the email needs it, for a send made with the service key (Thomas, 2026-12-19) — service only.
CREATE OR REPLACE FUNCTION public.loadq__incident_get_service(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when false then '{}'::jsonb else
    to_jsonb(i) || jsonb_build_object(
      'date', to_char(i.occurred_at at time zone 'America/Toronto','YYYY-MM-DD'),
      'time', to_char(i.occurred_at at time zone 'America/Toronto','HH24:MI'),
      'media', coalesce((select jsonb_agg(jsonb_build_object(
          'id', m.id, 'kind', m.kind, 'path', m.path, 'label', m.label,
          'taken_at', m.taken_at, 'bytes', m.bytes) order by m.taken_at)
        from public.loadq_incident_media m where m.incident_id = i.id), '[]'::jsonb),
      'sends', coalesce((select jsonb_agg(jsonb_build_object(
          'at', s.at, 'to', s.to_emails, 'by', s.sent_by_name, 'ok', s.ok) order by s.at desc)
        from public.loadq_incident_send s where s.incident_id = i.id), '[]'::jsonb))
  end
  from public.loadq_incidents i where i.id = p_id;
$function$;
revoke all on function public.loadq__incident_get_service(uuid) from public, anon, authenticated;
