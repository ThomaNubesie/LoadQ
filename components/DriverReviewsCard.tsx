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

const TAG_FR: Record<string, string> = { on_time: "À l’heure", safe_driving: "Conduite prudente", friendly: "Aimable", clean_car: "Voiture propre", good_music: "Bonne musique",
  late: "En retard", unsafe_driving: "Conduite dangereuse", rude: "Impoli", dirty_car: "Voiture sale", crowded: "Trop serré", wrong_dropoff: "Mauvais endroit de dépôt" };
const TAG_EN: Record<string, string> = { on_time: "On time", safe_driving: "Safe driving", friendly: "Friendly", clean_car: "Clean car", good_music: "Good music",
  late: "Late", unsafe_driving: "Unsafe driving", rude: "Rude", dirty_car: "Dirty car", crowded: "Too crowded", wrong_dropoff: "Wrong drop-off" };

export function ReviewItems({ reviews, fr }: { reviews: Rev[]; fr: boolean }) {
  if (!reviews.length) return <Text style={{ color: Colors.t3, fontSize: 12.5, marginTop: 6 }}>{fr ? "Aucun avis encore." : "No reviews yet."}</Text>;
  return (<>{reviews.map((r, i) => (
    <View key={i} style={{ paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <StarsText n={r.stars} />{r.client ? <Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 13 }}>{r.client}</Text> : null}
      </View>
      <Text style={{ color: Colors.t3, fontSize: 11, marginTop: 1 }}>
        {new Date(r.at).toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
        {r.trip ? ` · ${r.trip}` : ""}{r.route ? ` · ${r.route.replace(/→ (\w+)$/, (_m, d) => `→ ${DEST[d] ?? d}`)}` : ""}
      </Text>
      {!!r.comment && <Text style={{ color: Colors.t1, fontSize: 13.5, marginTop: 4 }}>« {r.comment} »</Text>}
      {!!r.tags?.length && <Text style={{ color: Colors.t2, fontSize: 11.5, marginTop: 3 }}>{r.tags.map((k) => (fr ? TAG_FR : TAG_EN)[k] ?? k).join(" · ")}</Text>}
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

// « Mes avis » — the driver's own reviews on his profile (2026-12-10). No client names (loadq_my_reviews).
export const MyReviewsCard = memo(function MyReviewsCard({ fr }: { fr: boolean }) {
  const [d, setD] = useState<{ reviews: number; avg_stars: number | null; by_star: number[]; list: Rev[] } | null>(null);
  useEffect(() => { supabase.rpc("loadq_my_reviews").then(({ data }) => setD((data as any)?.ok ? (data as any) : null)); }, []);
  if (!d) return null;
  const max = Math.max(1, ...(d.by_star ?? [0]));
  return (
    <View style={{ backgroundColor: Colors.card, borderRadius: 14, borderWidth: 1, borderColor: Colors.border, padding: 13, marginBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ flex: 1, color: Colors.t3, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 }}>{fr ? "MES AVIS" : "MY REVIEWS"}</Text>
        {d.reviews > 0 && d.avg_stars != null && <><StarsText n={Number(d.avg_stars)} /><Text style={{ color: Colors.t1, fontWeight: "900" }}>{Number(d.avg_stars).toFixed(1)}</Text>
          <Text style={{ color: Colors.t3, fontSize: 12 }}>· {d.reviews}</Text></>}
      </View>
      {d.reviews === 0 ? (
        <Text style={{ color: Colors.t2, fontSize: 12.5, marginTop: 6 }}>
          {fr ? "Pas encore d'avis. Les clients peuvent vous noter dans l'app LoadQ après le trajet." : "No reviews yet. Clients can rate you in the LoadQ app after the trip."}</Text>
      ) : (<>
        <View style={{ marginTop: 8, gap: 2 }}>
          {[5, 4, 3, 2, 1].map((st) => (
            <View key={st} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ width: 10, fontSize: 10.5, color: Colors.t2 }}>{st}</Text>
              <View style={{ flex: 1, height: 6, backgroundColor: Colors.cardAlt, borderRadius: 3 }}>
                <View style={{ width: `${((d.by_star?.[st - 1] ?? 0) / max) * 100}%`, height: 6, backgroundColor: "#F5A623", borderRadius: 3 }} /></View>
              <Text style={{ width: 18, textAlign: "right", fontSize: 10.5, color: Colors.t2 }}>{d.by_star?.[st - 1] ?? 0}</Text>
            </View>))}
        </View>
        <ReviewItems reviews={d.list.map((r) => ({ ...r, client: null, trip: null }))} fr={fr} />
      </>)}
    </View>);
});
