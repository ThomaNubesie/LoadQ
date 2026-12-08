-- A seat refunded or credited BEFORE its car left is not the driver's fare (found 2026-12-08): the live payout
-- recalculation (20261206010000) now skips it, and the seat lists carry 'adjusted' to show « Remboursé ».
-- No payout had been affected when this was written.
CREATE OR REPLACE FUNCTION public.loadq__payout_refresh(p_entry_ref uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p public.loadq_payouts; v_seats int; v_gross int; v_fee int; v_tax int; v_card int;
        v_card_seats int; v_card_fare int; v_col int;
begin
  if p_entry_ref is null then return; end if;
  select * into p from loadq_payouts where coalesce(entry_ref, entry_id) = p_entry_ref for update;
  if p.id is null or p.status <> 'due' or p.sent_at is not null then return; end if;

  select count(*), coalesce(sum(fare_cents),0), coalesce(sum(fee_cents),0),
         coalesce(sum(fare_cents) filter (where paid_to_driver),0)
    into v_seats, v_gross, v_fee, v_col
    from loadq_seats where entry_ref = p_entry_ref and status = 'paid'
       and not (adjusted is not null and adjusted_at < p.departed_at) /* refunded or credited before the car left */;
  v_tax := public.loadq_tax_within(v_fee, p.tax_region);
  select count(*), coalesce(sum(fare_cents),0) into v_card_seats, v_card_fare
    from loadq_seats where entry_ref = p_entry_ref and status = 'paid'
       and not (adjusted is not null and adjusted_at < p.departed_at) /* refunded or credited before the car left */ and method = 'card';
  v_card := round(v_card_fare * coalesce(nullif(public.loadq_setting('card_cost_ppm'),'')::int, 0) / 1000000.0)::int
          + v_card_seats * coalesce(nullif(public.loadq_setting('card_cost_fixed_cents'),'')::int, 0);

  update loadq_payouts
     set seats = v_seats, gross_cents = v_gross, fee_cents = v_fee,
         fee_tax_cents = v_tax, fee_net_cents = v_fee - v_tax,
         card_cost_cents = v_card,
         platform_net_cents = (v_fee - v_tax) - coalesce(trip_cost_cents,0) - v_card,
         driver_collected_cents = v_col,
         net_cents = v_gross - v_fee + coalesce(adjust_cents,0) - v_col
   where id = p.id;
end $function$;

CREATE OR REPLACE FUNCTION public.loadq__run_seats(p_entry_ref uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object(
           'id', s.id, 'seat_no', s.seat_no, 'name', s.passenger_name, 'phone', s.passenger_phone,
           'kind', s.kind, 'recipient_name', s.recipient_name, 'status', s.status, 'method', s.method,
           'pay_intent', s.pay_intent, 'to_driver', s.paid_to_driver, 'fare_cents', s.fare_cents,
           'reference', coalesce(s.group_ref, s.reference), 'paid_at', s.paid_at, 'adjusted', s.adjusted) order by s.seat_no), '[]'::json)
    from loadq_seats s where s.entry_ref = p_entry_ref and s.status <> 'released'
$function$;
