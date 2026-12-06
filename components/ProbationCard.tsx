import { useEffect, useState } from "react";
import { View, Text } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Colors } from "../constants/colors";
import { RaffleAPI, RaffleProbation } from "../services/raffle";
import { useStrings } from "../hooks/useStrings";

// Countdown that stands in for the raffle while a new driver serves their
// one-month probation (drivers.created_at + 1 month, waivable per driver —
// see migrations loadq_raffle_probation / loadq_probation_waiver).
//
// Renders NOTHING once probation is over or waived: RaffleAPI.probation()
// returns null, and the real <RaffleBanner/> takes over on its own. Self
// contained, so it can simply be dropped at the top of the home list.
// 2026-12-06 (Thomas chose version C of the pie mockup, with B's orange for "done"): one pie of
// the whole probation — days with a departure (orange), at the lot without one (light orange),
// absent (grey), days still to come (track). Server: loadq_probation_days.
// Shown on the home screen and on the loading-list screen (queue), so it stays in view.
const SIZE = 92;
const CX = SIZE / 2, CY = SIZE / 2, RAD = SIZE / 2 - 1;
const at = (a: number) => [CX + RAD * Math.sin(a), CY - RAD * Math.cos(a)];
const slice = (a0: number, a1: number) => {
  if (a1 - a0 >= 2 * Math.PI - 1e-6) return `M ${CX} ${CY - RAD} A ${RAD} ${RAD} 0 1 1 ${CX - 0.01} ${CY - RAD} Z`;
  const [x0, y0] = at(a0), [x1, y1] = at(a1);
  return `M ${CX} ${CY} L ${x0} ${y0} A ${RAD} ${RAD} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1} Z`;
};
const ABSENT = "#B9B2A5";

export default function ProbationCard() {
  const { t, lang } = useStrings();
  const [p, setP] = useState<RaffleProbation | null>(null);

  useEffect(() => {
    let alive = true;
    RaffleAPI.probation().then((r) => { if (alive) setP(r); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!p) return null;

  const left   = Math.max(0, p.days_left);
  const total  = Math.max(1, p.days_total);
  // Day 10 of 31 — days served, so it reads 1 on the first day, never 0.
  const served = Math.min(total, Math.max(1, total - left + 1));
  const dep = p.days_departed ?? 0, lot = p.days_at_lot ?? 0, abs = p.days_absent ?? 0;
  const parts: [number, string][] = [
    [dep, Colors.accentWarm], [lot, Colors.accentWarm + "55"], [abs, ABSENT],
    [Math.max(0, total - dep - lot - abs), Colors.cardAlt],
  ];
  const Dot = ({ c }: { c: string }) => <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: c, marginRight: 6 }} />;
  const date   = new Date(p.ends_at).toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA",
                                                        { day: "numeric", month: "short" });

  return (
    <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: Colors.card,
      borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, marginBottom: 12 }}>
      {/* Pie — starts at 12 o'clock, clockwise: departed, at the lot, absent, to come */}
      <Svg width={SIZE} height={SIZE}>
        {(() => {
          let a0 = 0;
          return parts.filter(([n]) => n > 0).map(([n, fill], i) => {
            const a1 = a0 + (n / total) * 2 * Math.PI; const d = slice(a0, a1); a0 = a1;
            return <Path key={i} d={d} fill={fill} stroke={Colors.card} strokeWidth={1.4} />;
          });
        })()}
      </Svg>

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
        </View>
        {/* Date line in the styling of option 1: progress on the left, open date right */}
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
}
