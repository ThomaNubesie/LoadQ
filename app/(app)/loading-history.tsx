import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { supabase } from "../../services/supabase";
import { HistoryAPI, LoadingHistoryRow } from "../../services/history";
import { getRegionName } from "../../constants/pricing";
import { Colors } from "../../constants/colors";
import { ArrowLeft, ArrowRight, CircleUserRound, Inbox } from "lucide-react-native";
import RunClients, { type RunSeat } from "../../components/RunClients";
import { useStrings } from "../../hooks/useStrings";

// 2026-12-06: each departure shows its clients and how each paid (loadq_my_runs — seats and payouts
// are kept past the midnight purge). A history row and its payout are written in the same
// transaction, so they are matched on driver + departure time.
type Run = { entry_ref: string; driver_id: string; departed_at: string; net_cents: number; driver_collected_cents: number; seats: RunSeat[] };

const REASON_LABEL: Record<string, string> = {
  departed:   "Departed",
  timeout_2h: "2h timeout",
  eod_close:  "Day close",
};
const REASON_COLOR: Record<string, string> = {
  departed:   "#22C55E",
  timeout_2h: Colors.yellow,
  eod_close:  Colors.red,
};

export default function LoadingHistoryScreen() {
  const router = useRouter();
  const [rows,    setRows]    = useState<LoadingHistoryRow[]>([]);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [runs,    setRuns]    = useState<Run[]>([]);
  const { lang } = useStrings();
  const fr = lang === "fr";
  const runFor = (driverId: string, endedAt: string) => {
    const t = new Date(endedAt).getTime();
    return runs.find((x) => x.driver_id === driverId && Math.abs(new Date(x.departed_at).getTime() - t) < 120_000);
  };
  const reloadRuns = async (admin: boolean) => {
    const { data } = await supabase.rpc("loadq_my_runs", { p_days: 7, p_all: admin });
    if (Array.isArray(data)) setRuns(data as Run[]);
  };

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      let admin = false;
      if (user) {
        const { data } = await supabase.from("drivers").select("is_admin").eq("id", user.id).maybeSingle();
        admin = !!data?.is_admin;
      }
      setIsAdmin(admin);
      setRows(admin ? await HistoryAPI.listAll() : await HistoryAPI.listMine());
      await reloadRuns(admin);
      setLoading(false);
    })();
  }, []);

  return (
    <SafeAreaView style={s.container} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.replace("/(app)/profile")}>
          <ArrowLeft size={20} color={Colors.t2} strokeWidth={2} />
        </TouchableOpacity>
        <Text style={s.title}>Loading history</Text>
        <View style={{ width: 24 }} />
      </View>

      <Text style={s.scopeNote}>
        {isAdmin === null ? "" : isAdmin
          ? `All drivers · ${rows.length} most recent sessions`
          : "Your loading sessions · last 7 days"}
      </Text>

      {loading ? (
        <View style={s.center}><ActivityIndicator color={Colors.accent} /></View>
      ) : rows.length === 0 ? (
        <View style={s.center}>
          <View style={{ marginBottom:10 }}>
            <Inbox size={44} color={Colors.t2} strokeWidth={2} />
          </View>
          <Text style={s.emptyText}>No loading sessions recorded yet.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          {rows.map(r => {
            const start = r.load_start_at ? new Date(r.load_start_at) : null;
            const end   = new Date(r.ended_at);
            const mins  = start ? Math.round((end.getTime() - start.getTime()) / 60000) : null;
            return (
              <View key={r.id} style={s.row}>
                <View style={s.rowTop}>
                  {isAdmin && (
                    r.driver?.avatar_url
                      ? <Image source={{ uri: r.driver.avatar_url }} style={s.avatar} />
                      : <View style={s.avatarFallback}><CircleUserRound size={18} color={Colors.t1} strokeWidth={2} /></View>
                  )}
                  <View style={{ flex: 1 }}>
                    {isAdmin && <Text style={s.driverName}>{r.driver?.full_name || "Driver"}</Text>}
                    <View style={{ flexDirection:"row", alignItems:"center", gap:4 }}>
                      <Text style={s.route}>{r.zone_id}</Text>
                      <ArrowRight size={12} color={Colors.t2} strokeWidth={2} />
                      <Text style={s.route}>{getRegionName(r.destination_region) || "—"}</Text>
                    </View>
                  </View>
                  <View style={[s.reasonBadge, { backgroundColor: (REASON_COLOR[r.end_reason] || Colors.t3) + "22", borderColor: (REASON_COLOR[r.end_reason] || Colors.t3) + "55" }]}>
                    <Text style={[s.reasonText, { color: REASON_COLOR[r.end_reason] || Colors.t3 }]}>
                      {REASON_LABEL[r.end_reason] || r.end_reason}
                    </Text>
                  </View>
                </View>
                <View style={s.metaRow}>
                  <Text style={s.meta}>
                    {end.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </Text>
                  <Text style={s.meta}>· {r.seats_filled} seats</Text>
                  {mins !== null && <Text style={s.meta}>· {mins} min loaded</Text>}
                </View>
                {(() => {
                  const run = r.end_reason === "departed" ? runFor(r.driver_id, r.ended_at) : undefined;
                  if (!run || run.seats.length === 0) return null;
                  return <RunClients compact seats={run.seats} fr={fr} canCollect={!isAdmin}
                    onChanged={() => reloadRuns(!!isAdmin)} title={fr ? "Clients et paiements" : "Clients and payments"} />;
                })()}
              </View>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container:      { flex:1, backgroundColor:Colors.bg },
  header:         { flexDirection:"row", alignItems:"center", justifyContent:"space-between", padding:16, borderBottomWidth:0.5, borderBottomColor:Colors.border },
  back:           { fontSize:20, color:Colors.t2, width:24 },
  title:          { fontSize:17, fontWeight:"700", color:Colors.t1 },
  scopeNote:      { fontSize:11, color:Colors.t3, paddingHorizontal:16, paddingVertical:10 },
  center:         { flex:1, alignItems:"center", justifyContent:"center", padding:32 },
  emptyEmoji:     { fontSize:44, marginBottom:10 },
  emptyText:      { fontSize:14, color:Colors.t2, textAlign:"center" },
  row:            { backgroundColor:Colors.card, borderRadius:12, padding:12, marginBottom:8, borderWidth:0.5, borderColor:Colors.border },
  rowTop:         { flexDirection:"row", alignItems:"center", gap:10 },
  avatar:         { width:34, height:34, borderRadius:17, backgroundColor:Colors.cardAlt },
  avatarFallback: { width:34, height:34, borderRadius:17, backgroundColor:Colors.bg, alignItems:"center", justifyContent:"center", borderWidth:0.5, borderColor:Colors.border },
  driverName:     { fontSize:13, fontWeight:"700", color:Colors.t1 },
  route:          { fontSize:12, color:Colors.t2, marginTop:2 },
  reasonBadge:    { borderRadius:6, paddingHorizontal:7, paddingVertical:3, borderWidth:0.5 },
  reasonText:     { fontSize:10, fontWeight:"700" },
  metaRow:        { flexDirection:"row", gap:6, marginTop:8, flexWrap:"wrap" },
  meta:           { fontSize:11, color:Colors.t3 },
});
