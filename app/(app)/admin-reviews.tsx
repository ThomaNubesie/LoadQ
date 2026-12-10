// « Avis » in the app — clients' reviews and stars for each driver (Thomas, 2026-12-10; same as the tablet).
// Principal admin / admins (the server refuses anyone else). Tap a driver for his reviews.
import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { supabase } from "../../services/supabase";
import { useStrings } from "../../hooks/useStrings";
import { ReviewItems, StarsText, type Rev } from "../../components/DriverReviewsCard";

type Row = { driver_id: string; name: string; reviews: number; avg_stars: number; by_star: number[]; with_comment: number; last_at: string };

export default function AdminReviewsScreen() {
  const router = useRouter();
  const { lang } = useStrings(); const fr = lang === "fr";
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [revs, setRevs] = useState<Record<string, Rev[]>>({});
  useEffect(() => {
    supabase.rpc("loadq_driver_reviews", { p_driver: null }).then(({ data }) => {
      const d = data as any;
      if (!d?.ok) return setErr(fr ? "Réservé à l'administrateur." : "Admins only.");
      setRows(d.drivers ?? []);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (!revs[id]) {
      const { data } = await supabase.rpc("loadq_driver_reviews", { p_driver: id });
      setRevs((m) => ({ ...m, [id]: (data as any)?.ok ? (data as any).reviews ?? [] : [] }));
    }
  };
  const total = (rows ?? []).reduce((n, r) => n + r.reviews, 0);
  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{fr ? "Avis des clients" : "Client reviews"}</Text>
        <View style={{ width: 22 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {rows && <Text style={s.note}>{total} {fr ? "avis" : "reviews"} · {rows.length} {fr ? "chauffeur(s)" : "driver(s)"}</Text>}
        {err && <Text style={[s.note, { color: Colors.red }]}>{err}</Text>}
        {!err && !rows && <ActivityIndicator color={Colors.accent} style={{ marginTop: 20 }} />}
        {rows && rows.length === 0 && <Text style={s.note}>{fr ? "Aucun client n'a encore noté de chauffeur." : "No client has rated a driver yet."}</Text>}
        {rows?.map((r) => (
          <TouchableOpacity key={r.driver_id} style={s.card} activeOpacity={0.85} onPress={() => toggle(r.driver_id)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{open === r.driver_id ? "▾ " : "▸ "}{r.name}</Text>
                <Text style={s.sub}>{r.reviews} {fr ? "avis" : "reviews"}{r.with_comment ? ` · ${r.with_comment} ${fr ? "avec commentaire" : "with comment"}` : ""}</Text>
              </View>
              <View style={{ alignItems: "center" }}>
                <Text style={{ fontSize: 22, fontWeight: "900", color: Colors.t1 }}>{Number(r.avg_stars).toFixed(1)}</Text>
                <StarsText n={Number(r.avg_stars)} size={12} />
              </View>
            </View>
            <View style={{ marginTop: 8, gap: 2 }}>
              {[5, 4, 3, 2, 1].map((st) => {
                const max = Math.max(1, ...r.by_star);
                return (
                  <View key={st} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={{ width: 10, fontSize: 10.5, color: Colors.t2 }}>{st}</Text>
                    <View style={{ flex: 1, height: 6, backgroundColor: Colors.cardAlt, borderRadius: 3 }}>
                      <View style={{ width: `${(r.by_star[st - 1] / max) * 100}%`, height: 6, backgroundColor: "#F5A623", borderRadius: 3 }} /></View>
                    <Text style={{ width: 18, textAlign: "right", fontSize: 10.5, color: Colors.t2 }}>{r.by_star[st - 1]}</Text>
                  </View>);
              })}
            </View>
            {open === r.driver_id && (revs[r.driver_id] ? <ReviewItems reviews={revs[r.driver_id]} fr={fr} /> : <ActivityIndicator color={Colors.accent} style={{ marginTop: 8 }} />)}
          </TouchableOpacity>))}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 0.5, borderBottomColor: Colors.border },
  title: { fontSize: 17, fontWeight: "800", color: Colors.t1 },
  note: { fontSize: 12.5, color: Colors.t2, marginBottom: 8 },
  card: { backgroundColor: Colors.card, borderRadius: 13, borderWidth: 1, borderColor: Colors.border, padding: 12, marginBottom: 10 },
  name: { fontSize: 15, fontWeight: "800", color: Colors.t1 },
  sub: { fontSize: 11.5, color: Colors.t3, marginTop: 2 },
});
