import { useEffect, useState } from "react";
import { View, Text } from "react-native";
import Svg, { Circle } from "react-native-svg";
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
const R = 40;        // ring radius, matching the mockup
const SW = 9;        // stroke width
const C = 2 * Math.PI * R;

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
  const frac   = Math.min(1, Math.max(0, served / total));
  const date   = new Date(p.ends_at).toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA",
                                                        { day: "numeric", month: "short" });

  return (
    <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: Colors.card,
      borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, marginBottom: 12 }}>
      {/* Ring — track + progress arc, starting at 12 o'clock */}
      <View style={{ width: R * 2 + SW, height: R * 2 + SW, alignItems: "center", justifyContent: "center" }}>
        <Svg width={R * 2 + SW} height={R * 2 + SW} style={{ position: "absolute" }}>
          <Circle cx={R + SW / 2} cy={R + SW / 2} r={R} stroke={Colors.cardAlt} strokeWidth={SW} fill="none" />
          <Circle cx={R + SW / 2} cy={R + SW / 2} r={R} stroke={Colors.accentWarm} strokeWidth={SW} fill="none"
            strokeDasharray={`${C}`} strokeDashoffset={C * (1 - frac)} strokeLinecap="round"
            transform={`rotate(-90 ${R + SW / 2} ${R + SW / 2})`} />
        </Svg>
        <Text style={{ fontSize: 26, fontWeight: "900", color: Colors.t1, lineHeight: 30 }}>{left}</Text>
        <Text style={{ fontSize: 10.5, color: Colors.t3 }}>{left === 1 ? t.probDay : t.probDays}</Text>
      </View>

      <View style={{ flex: 1, marginLeft: 14 }}>
        <Text style={{ fontSize: 15, fontWeight: "900", color: Colors.t1 }}>{t.raffleTitle}</Text>
        <Text style={{ fontSize: 12, color: Colors.t2, marginTop: 6 }}>{t.probUnlock}</Text>
        {/* Date line in the styling of option 1: progress on the left, open date right */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: Colors.accentWarmText }}>
            {t("probDayOf", { n: served, total })}
          </Text>
          <Text style={{ fontSize: 12, fontWeight: "700", color: Colors.t2 }}>
            {t("probOpens", { date })}
          </Text>
        </View>
      </View>
    </View>
  );
}
