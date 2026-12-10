// Clients' reviews of a driver, in the app (Thomas, 2026-12-10: "put the reviews in the driver app too").
// Same data as the tablet: loadq_driver_reviews (principal admin / admins; nothing for anyone else).
// ReviewItems is shared with the « Avis » admin screen.
import { memo, useEffect, useState } from "react";
import { View, Text } from "react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";

export type Rev = { at: string; stars: number; tags: string[] | null; comment: string | null; client: string | null; trip: string | null; route: string | null };
const STAR = "#F5A623";
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };

export const StarsText = ({ n, size = 14 }: { n: number; size?: number }) => (
  <Text style={{ fontSize: size, color: STAR, letterSpacing: 1 }}>{"★".repeat(Math.round(n))}<Text style={{ color: Colors.border }}>{"★".repeat(5 - Math.round(n))}</Text></Text>);

export function ReviewItems({ reviews, fr }: { reviews: Rev[]; fr: boolean }) {
  if (!reviews.length) return <Text style={{ color: Colors.t3, fontSize: 12.5, marginTop: 6 }}>{fr ? "Aucun avis encore." : "No reviews yet."}</Text>;
  return (<>{reviews.map((r, i) => (
    <View key={i} style={{ paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <StarsText n={r.stars} /><Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 13 }}>{r.client ?? (fr ? "Client" : "Client")}</Text>
      </View>
      <Text style={{ color: Colors.t3, fontSize: 11, marginTop: 1 }}>
        {new Date(r.at).toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
        {r.trip ? ` · ${r.trip}` : ""}{r.route ? ` · ${r.route.replace(/→ (\w+)$/, (_m, d) => `→ ${DEST[d] ?? d}`)}` : ""}
      </Text>
      {!!r.comment && <Text style={{ color: Colors.t1, fontSize: 13.5, marginTop: 4 }}>« {r.comment} »</Text>}
      {!!r.tags?.length && <Text style={{ color: Colors.t2, fontSize: 11.5, marginTop: 3 }}>{r.tags.join(" · ")}</Text>}
    </View>))}</>);
}

export default memo(function DriverReviewsCard({ driverId, fr }: { driverId: string; fr: boolean }) {
  const [revs, setRevs] = useState<Rev[] | null>(null);
  useEffect(() => {
    supabase.rpc("loadq_driver_reviews", { p_driver: driverId }).then(({ data }) => setRevs((data as any)?.ok ? (data as any).reviews ?? [] : null));
  }, [driverId]);
  if (revs === null) return null;
  const avg = revs.length ? revs.reduce((n, r) => n + r.stars, 0) / revs.length : 0;
  return (
    <View style={{ backgroundColor: Colors.card, borderRadius: 14, borderWidth: 1, borderColor: Colors.border, padding: 13, marginBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ flex: 1, color: Colors.t3, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 }}>{fr ? "AVIS DES CLIENTS" : "CLIENT REVIEWS"}</Text>
        {revs.length > 0 && <><StarsText n={avg} /><Text style={{ color: Colors.t1, fontWeight: "900" }}>{avg.toFixed(1)}</Text>
          <Text style={{ color: Colors.t3, fontSize: 12 }}>· {revs.length}</Text></>}
      </View>
      <ReviewItems reviews={revs.slice(0, 20)} fr={fr} />
    </View>);
});
