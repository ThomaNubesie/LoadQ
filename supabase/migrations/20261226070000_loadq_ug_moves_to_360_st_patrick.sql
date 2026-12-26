-- 2026-12-26 (Thomas: "on both driver, passenger and tablet, update UG to the new address"):
-- since 2026-12-25 every Ottawa departure leaves from 360 St Patrick St (announcement new_lot_360_st_patrick).
-- The lot keeps its id 'ottawa-universal-grocery' (raffle config, daily rules, tablet, app and functions all key on it);
-- only its name, address and GPS point move. Coordinates = OpenStreetMap for 360 St Patrick St (K1N 7L5), ~450 m north
-- of 140 George St — outside the old 300 m radius, so presence / roll call / lot visits need the new point.
update public.zones
   set name = '360 St Patrick',
       address = '360 St Patrick St, Ottawa, ON K1N 7L5',
       latitude = 45.4320643,
       longitude = -75.6891451
 where id = 'ottawa-universal-grocery';

-- incident reports: the default location was hard-coded to 140, rue George
CREATE OR REPLACE FUNCTION public.loadq_incident_new(p_zone text DEFAULT 'ottawa-universal-grocery'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_year text; v_n int; v_no text;
begin
  if not public.loadq_can_write_list(p_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;
  v_year := to_char(now() at time zone 'America/Toronto', 'YYYY');
  select coalesce(max(substring(incident_no from '\d+$')::int), 0) + 1 into v_n
    from public.loadq_incidents where incident_no like 'INC-' || v_year || '-%';
  v_no := 'INC-' || v_year || '-' || lpad(v_n::text, 4, '0');
  return jsonb_build_object('ok',true,
    'incident_no', v_no,
    'date', to_char(now() at time zone 'America/Toronto', 'YYYY-MM-DD'),
    'time', to_char(now() at time zone 'America/Toronto', 'HH24:MI'),
    'location', (select coalesce(z.name || ' — 360, rue St Patrick, Ottawa (Ontario)',
                                 '360, rue St Patrick, Ottawa (Ontario)')
                   from public.zones z where z.id = p_zone and false),  -- keep the form's own default
    'default_location', '360, rue St Patrick, Ottawa (Ontario)',
    'recorded_by_name', (select d.full_name from public.drivers d where d.id = auth.uid()),
    'recipients', public.loadq_incident_recipients());
end $function$
;

CREATE OR REPLACE FUNCTION public.loadq_incident_save(p_id uuid, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_zone text; v_id uuid; v_no text; v_when timestamptz;
begin
  v_zone := coalesce(p_body->>'zone_id','ottawa-universal-grocery');
  if not public.loadq_can_write_list(v_zone) then
    return jsonb_build_object('ok',false,'error','not_a_list_writer'); end if;

  -- date + time come from the form as text so the writer can correct them
  v_when := coalesce(
    (nullif(p_body->>'date','') || ' ' || coalesce(nullif(p_body->>'time',''),'00:00'))::timestamp
      at time zone 'America/Toronto',
    now());
  v_no := nullif(trim(coalesce(p_body->>'incident_no','')),'');
  if v_no is null then return jsonb_build_object('ok',false,'error','incident_no_required'); end if;

  if p_id is null then
    insert into public.loadq_incidents (incident_no, zone_id, occurred_at, location,
      plate, make, model, color, passengers, driver_desc,
      obs_solicitation, obs_cash, obs_hailed, obs_no_licence, description,
      recorded_by, recorded_by_name, status)
    values (v_no, v_zone, v_when,
      coalesce(nullif(p_body->>'location',''), '360, rue St Patrick, Ottawa (Ontario)'),
      nullif(p_body->>'plate',''), nullif(p_body->>'make',''), nullif(p_body->>'model',''),
      nullif(p_body->>'color',''), nullif(p_body->>'passengers','')::int, nullif(p_body->>'driver_desc',''),
      coalesce((p_body->>'obs_solicitation')::boolean,false), coalesce((p_body->>'obs_cash')::boolean,false),
      coalesce((p_body->>'obs_hailed')::boolean,false), coalesce((p_body->>'obs_no_licence')::boolean,false),
      nullif(p_body->>'description',''),
      auth.uid(),
      coalesce(nullif(p_body->>'recorded_by_name',''),
               (select d.full_name from public.drivers d where d.id = auth.uid())),
      coalesce(nullif(p_body->>'status',''),'draft'))
    returning id into v_id;
  else
    update public.loadq_incidents set
      incident_no = v_no, zone_id = v_zone, occurred_at = v_when,
      location = coalesce(nullif(p_body->>'location',''), location),
      plate = nullif(p_body->>'plate',''), make = nullif(p_body->>'make',''),
      model = nullif(p_body->>'model',''), color = nullif(p_body->>'color',''),
      passengers = nullif(p_body->>'passengers','')::int, driver_desc = nullif(p_body->>'driver_desc',''),
      obs_solicitation = coalesce((p_body->>'obs_solicitation')::boolean,false),
      obs_cash = coalesce((p_body->>'obs_cash')::boolean,false),
      obs_hailed = coalesce((p_body->>'obs_hailed')::boolean,false),
      obs_no_licence = coalesce((p_body->>'obs_no_licence')::boolean,false),
      description = nullif(p_body->>'description',''),
      recorded_by_name = coalesce(nullif(p_body->>'recorded_by_name',''), recorded_by_name),
      status = coalesce(nullif(p_body->>'status',''), status),
      updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  end if;

  return jsonb_build_object('ok',true,'id',v_id,'incident_no',v_no);
end $function$
;
