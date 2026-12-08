import { memo, useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { supabase } from "../services/supabase";
import { View, Text } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { Colors } from "../constants/colors";
import { type RaffleProbation } from "../services/raffle";
import { useStrings } from "../hooks/useStrings";

// Stands in for the raffle while a new driver serves their one-month probation
// (drivers.created_at + 1 month, or drivers.probation_ends_at, waivable per
// driver — see migrations loadq_raffle_probation / loadq_probation_waiver /
// loadq_probation_end_override).
//
// Renders NOTHING once probation is over or waived: RaffleAPI.probation()
// returns null, and the real <RaffleBanner/> takes over on its own. Self
// contained, so it can simply be dropped at the top of the home list.
// 2026-12-06 (Thomas: version C's days, drawn like version B): a clock pie, one slice per day of
// probation, filling clockwise from 12 o'clock — each slice coloured by that day: a departure
// (orange), at the lot without one (light orange), absent (grey), today with nothing yet (dark
// orange), days still to come (track). "17/30" in the middle. Server: loadq_probation_days.
// Shown on the home screen and on the loading-list screen (queue), so it stays in view.
const SIZE = 96;
const CX = SIZE / 2, CY = SIZE / 2, RAD = SIZE / 2 - 1, HOLE = 18;
const at = (a: number) => [CX + RAD * Math.sin(a), CY - RAD * Math.cos(a)];
const slice = (a0: number, a1: number) => {
  if (a1 - a0 >= 2 * Math.PI - 1e-6) return `M ${CX} ${CY - RAD} A ${RAD} ${RAD} 0 1 1 ${CX - 0.01} ${CY - RAD} Z`;
  const [x0, y0] = at(a0), [x1, y1] = at(a1);
  return `M ${CX} ${CY} L ${x0} ${y0} A ${RAD} ${RAD} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1} Z`;
};
const ABSENT = "#B9B2A5";

// memo (2026-12-08): the loading-list screen redraws every second while a car loads; the pie must not.
export default memo(function ProbationCard() {
  const { t, lang } = useStrings();
  const [p, setP] = useState<RaffleProbation | null>(null);

  // 2026-12-08: it used to ask once, on mount — one failed request (weak signal at the lot, sign-in not
  // finished) hid the pie until the app restarted. Now: every time the screen comes into view and every
  // 10 minutes; a failed request keeps the last good pie instead of hiding it.
  useFocusEffect(useCallback(() => {
    let alive = true;
    const load = async () => {
      const { data, error } = await supabase.rpc("loadq_probation_days");
      if (!alive || error) return;                       // keep what is on screen
      const r = data as RaffleProbation | null;
      setP(r && r.in_probation ? r : null);
    };
    load();
    const iv = setInterval(load, 10 * 60_000);
    return () => { alive = false; clearInterval(iv); };
  }, []));

  if (!p) return null;

  const left   = Math.max(0, p.days_left);
  const total  = Math.max(1, p.days_total);
  // Day 10 of 31 — days served, so it reads 1 on the first day, never 0.
  const served = Math.min(total, Math.max(1, total - left + 1));
  const dep = p.days_departed ?? 0, lot = p.days_at_lot ?? 0, abs = p.days_absent ?? 0;
  const KIND: Record<string, string> = { departed: Colors.accentWarm, at_lot: Colors.accentWarm + "55",
    absent: ABSENT, today_none: Colors.accentWarmText };
  const kinds = p.day_kinds ?? [];
  const Dot = ({ c }: { c: string }) => <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: c, marginRight: 6 }} />;
  const date   = new Date(p.ends_at).toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA",
                                                        { day: "numeric", month: "short" });

  return (
    <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: Colors.card,
      borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, marginBottom: 12 }}>
      {/* Clock pie — one slice per day, starting at 12 o'clock */}
      <View style={{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }}>
        <Svg width={SIZE} height={SIZE} style={{ position: "absolute" }}>
          {Array.from({ length: total }, (_, i) => (
            <Path key={i} d={slice((i / total) * 2 * Math.PI, ((i + 1) / total) * 2 * Math.PI)}
              fill={KIND[kinds[i]] ?? Colors.cardAlt} stroke={Colors.card} strokeWidth={total > 40 ? 0.6 : 1.2} />
          ))}
          <Circle cx={CX} cy={CY} r={HOLE} fill={Colors.card} />
        </Svg>
        <Text style={{ fontSize: 17, fontWeight: "900", color: Colors.t1, lineHeight: 20 }}>{served}</Text>
        <Text style={{ fontSize: 9.5, fontWeight: "700", color: Colors.t3, lineHeight: 11 }}>/{total}</Text>
      </View>

      <View style={{ flex: 1, marginLeft: 14 }}>
        <Text style={{ fontSize: 15, fontWeight: "900", color: Colors.t1 }}>{t.raffleTitle}</Text>
        <Text style={{ fontSize: 12, color: Colors.t2, marginTop: 2 }}>{t("probOpens", { date })}</Text>
        <Text style={{ fontSize: 11.5, color: Colors.t3, marginTop: 2 }}>
          {t("probSignedUp", { date: new Date(p.signed_up_at).toLocaleString(lang === "fr" ? "fr-CA" : "en-CA",
            { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) })}
        </Text>
        <View style={{ marginTop: 7, gap: 3 }}>
          {([[dep, Colors.accentWarm, "probDeparted"], [lot, Colors.accentWarm + "55", "probAtLot"], [abs, ABSENT, "probAbsent"]] as [number, string, string][])
            .map(([n, c, k]) => (
              <View key={k} style={{ flexDirection: "row", alignItems: "center" }}>
                <Dot c={c} /><Text style={{ fontSize: 12, color: Colors.t2 }}>{t(k as any, { n })}</Text>
              </View>))}
          {kinds[kinds.length - 1] === "today_none" && (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Dot c={Colors.accentWarmText} /><Text style={{ fontSize: 12, color: Colors.t2 }}>{t.probToday}</Text>
            </View>)}
        </View>
        {/* Progress on the left, days remaining on the right */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: Colors.accentWarmText }}>
            {t("probDayOf", { n: served, total })}
          </Text>
          <Text style={{ fontSize: 12, fontWeight: "700", color: Colors.t2 }}>
            {t("probLeftN", { n: left })}
          </Text>
        </View>
      </View>
    </View>
  );
});
