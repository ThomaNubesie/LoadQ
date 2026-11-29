-- Incident reports also go to Poparide and Kangaride, ticked by default (Thomas, 2026-11-29).
insert into public.loadq_incident_recipient (label, email, default_on, active, sort_order)
select v.label, v.email, true, true, v.ord
  from (values ('Poparide (support)', 'support@poparide.com', 30), ('Kangaride (info)', 'info@kangaride.com', 31)) v(label, email, ord)
 where not exists (select 1 from public.loadq_incident_recipient r where lower(r.email) = v.email);
