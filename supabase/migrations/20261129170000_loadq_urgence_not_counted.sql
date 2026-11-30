-- An urgence can be marked "not counted" (kept in the history, ignored by the 1/week, 2/month
-- limits). Thomas, 2026-11-29: Fabio Tiem's urgence of Nov 29 07:41 "should not count, it was never used".
alter table public.loadq_urgence add column if not exists not_counted boolean not null default false;
alter table public.loadq_urgence add column if not exists not_counted_note text;

create or replace function public.loadq_urgence_allowance(p_driver uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_local      timestamp := now() at time zone 'America/Toronto';
  v_week_start timestamptz := date_trunc('week',  v_local) at time zone 'America/Toronto';   -- Monday 00:00
  v_month_start timestamptz := date_trunc('month', v_local) at time zone 'America/Toronto';
  v_next_week  timestamptz := (date_trunc('week',  v_local) + interval '1 week')  at time zone 'America/Toronto';
  v_next_month timestamptz := (date_trunc('month', v_local) + interval '1 month') at time zone 'America/Toronto';
  v_week int; v_month int; v_next timestamptz; v_last timestamptz;
begin
  select count(*) filter (where granted_at >= v_week_start),
         count(*) filter (where granted_at >= v_month_start),
         max(granted_at)
    into v_week, v_month, v_last
  from public.loadq_urgence
  where driver_id = p_driver and cancelled_at is null and not not_counted
    and granted_at >= least(v_week_start, v_month_start);

  if v_week >= 1 and v_month >= 2 then v_next := greatest(v_next_week, v_next_month);
  elsif v_month >= 2 then v_next := v_next_month;
  elsif v_week >= 1 then v_next := v_next_week;
  end if;

  return jsonb_build_object(
    'ok', v_week < 1 and v_month < 2,
    'week_used', v_week, 'week_limit', 1,
    'month_used', v_month, 'month_limit', 2,
    'next_ok_at', v_next,
    'last_at', (select max(granted_at) from public.loadq_urgence where driver_id = p_driver and cancelled_at is null and not not_counted));
end $function$;

update public.loadq_urgence set not_counted = true, not_counted_note = 'jamais utilisée — Thomas, 29 nov.'
 where id = '909df6f4-0959-4b2c-a7b7-d782d4c9cc79';
