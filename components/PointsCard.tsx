// Passenger points (2026-12-05, Thomas): 500 per paid trip, 250 per review, 3,000 for downloading the
// app through a receipt link (once per phone number), 3,000 each for a referral at the friend's first
// trip, up to 1,000,000. Not redeemable yet. Data: loadq_my_points.
//   PointsPill  — the balance on the home screen (tap → details)
//   PointsDetails — the "Mes points" screen: balance, invite, history (date + time, credited/used), rules
// A pending invite code (from the invite link) is recorded once the passenger account exists.
import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, Share } from "react-native";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import { useStrings } from "../hooks/useStrings";

export const PENDING_INVITE = "loadq.pending_invite";
export type Pts = { balance: number; cap: number; rules: Record<string, string>; invite_link: string; invited_by: string | null;
  history: { kind: string; points: number; note: string | null; at: string }[] };

const fmt = (n: number, fr: boolean) => n.toLocaleString(fr ? "fr-CA" : "en-CA");
const ACC = (Colors as any).accentP ?? Colors.accent;

export function usePoints() {
  const [p, setP] = useState<Pts | null>(null);
  const load = useCallback(async () => {
    try {
      const code = await AsyncStorage.getItem(PENDING_INVITE);
      if (code) { await supabase.rpc("loadq_passenger_set_inviter", { p_code: code }); await AsyncStorage.removeItem(PENDING_INVITE); }
    } catch { /* ignore */ }
    const { data } = await supabase.rpc("loadq_my_points");
    if (data?.ok) setP(data as Pts);
  }, []);
  useEffect(() => { load(); }, [load]);
  return { p, reload: load };
}

export function PointsPill() {
  const router = useRouter();
  const { lang } = useStrings();
  const { p } = usePoints();
  if (!p) return null;
  return (
    <TouchableOpacity onPress={() => router.push("/(passenger)/points" as any)} activeOpacity={0.8} hitSlop={6}
      // Black pill, white text (Thomas, 2026-12-20) — reads on the map and on every theme.
      style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#15171C", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 6, marginRight: 8 }}>
      <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "900" }}>★ {fmt(p.balance, lang === "fr")}</Text>
      <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "700", opacity: 0.85 }}>pts</Text>
    </TouchableOpacity>
  );
}

export function PointsDetails({ p }: { p: Pts }) {
  const { t, lang } = useStrings();
  const fr = lang === "fr";
  const n = (k: string) => fmt(Number(p.rules?.[k] ?? 0), fr);
  const invite = () => Share.share({ message: t("ptsInviteMsg", { n: n("referral"), link: p.invite_link }) }).catch(() => {});
  const label = { color: Colors.t3, fontSize: 10, fontWeight: "800" as const, letterSpacing: 1.2, textTransform: "uppercase" as const, marginTop: 18, marginBottom: 4 };
  return (
    <View>
      <View style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: ACC, borderRadius: 16, padding: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Text style={{ color: ACC, fontSize: 42, fontWeight: "900" }}>{fmt(p.balance, fr)}</Text>
          <Text style={{ color: Colors.t2, fontSize: 13, fontWeight: "700" }}>pts · {t("ptsMax", { max: fmt(p.cap, fr) })}</Text>
        </View>
        <Text style={{ color: Colors.t2, fontSize: 12.5, marginTop: 2 }}>{t("ptsSoon")}</Text>
        {p.invited_by && <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 4 }}>{t("ptsInvitedBy", { name: p.invited_by })}</Text>}
        <TouchableOpacity onPress={invite} activeOpacity={0.85} style={{ backgroundColor: ACC, borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 12 }}>
          <Text style={{ color: "#fff", fontWeight: "900", fontSize: 15 }}>{t("ptsInvite")} · +{n("referral")} pts</Text>
        </TouchableOpacity>
      </View>

      <Text style={label}>{t("ptsHistory")}</Text>
      {p.history.length === 0 && <Text style={{ color: Colors.t3, fontSize: 13 }}>{t("ptsEmpty")}</Text>}
      {p.history.map((h, i) => {
        const d = new Date(h.at);
        const when = d.toLocaleDateString(fr ? "fr-CA" : "en-CA", { day: "numeric", month: "short", year: "numeric" }) + " · " +
                     d.toLocaleTimeString(fr ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit" });
        const plus = h.points >= 0;
        return (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 9, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: Colors.t1, fontSize: 13.5, fontWeight: "700" }}>{t(`ptsKind_${h.kind}` as any)}</Text>
              <Text style={{ color: Colors.t3, fontSize: 11.5, marginTop: 1 }}>{when} · {plus ? t("ptsCredited") : t("ptsUsed")}</Text>
            </View>
            <Text style={{ color: plus ? Colors.green : Colors.red, fontSize: 14, fontWeight: "900" }}>{plus ? "+" : "−"}{fmt(Math.abs(h.points), fr)}</Text>
          </View>);
      })}

      <Text style={label}>{t("ptsRules")}</Text>
      {[t("ptsRuleTrip", { n: n("trip") }), t("ptsRuleReview", { n: n("review") }), t("ptsRuleDownload", { n: n("download") }),
        t("ptsRuleReferral", { n: n("referral") }), t("ptsRuleCap", { max: fmt(p.cap, fr) }), t("ptsRuleOnce"), t("ptsRuleRedeem")].map((r) => (
        <Text key={r} style={{ color: Colors.t2, fontSize: 12.5, marginTop: 3, lineHeight: 18 }}>• {r}</Text>))}
    </View>
  );
}
