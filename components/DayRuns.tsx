// My Loading — pick a day, see that day's departures, their clients and who paid (Thomas, 2026-12-07:
// "driver should be able to select a day to see his loading, passengers who paid etc.").
// Days come from loadq_my_run_days (last 30 days with departures); a day's runs from loadq_my_runs_on.
// The driver can still confirm money collected on the way (« Reçu ») on any day shown.
import { memo, useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import RunClients, { type RunSeat } from "./RunClients";
import { getRegionName } from "../constants/pricing";

type Day = { day: string; runs: number; clients: number; owing: number };
type Run = { entry_ref: string; zone_id: string | null; destination: string | null; departed_at: string;
  gross_cents: number; net_cents: number; driver_collected_cents: number; seats: RunSeat[] };

const torontoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });   // YYYY-MM-DD
const money = (c: number) => `${((c ?? 0) / 100).toFixed(2).replace(".", ",")} $`;

export default memo(function DayRuns({ fr, refreshKey, onLatestZone }: { fr: boolean; refreshKey?: number; onLatestZone?: (zone: string) => void }) {
  const today = torontoToday();
  const [days, setDays] = useState<Day[]>([]);
  const [sel, setSel] = useState(today);
  const [runs, setRuns] = useState<Run[] | null>(null);

  const loadDays = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_my_run_days", { p_days: 30 });
    if (Array.isArray(data)) setDays(data as Day[]);
  }, []);
  const loadRuns = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_my_runs_on", { p_day: sel });
    if (Array.isArray(data)) {
      setRuns(data as Run[]);
      const z = (data as Run[]).slice(-1)[0]?.zone_id; if (z && sel === today) onLatestZone?.(z);
    }
  }, [sel, today, onLatestZone]);
  useEffect(() => { loadDays(); }, [loadDays, refreshKey]);
  useFocusEffect(useCallback(() => { loadDays(); loadRuns(); }, [loadDays, loadRuns]));   // fresh when My Loading comes back on screen
  useEffect(() => { loadRuns(); }, [loadRuns, refreshKey]);

  const label = (d: string) => {
    if (d === today) return fr ? "Aujourd'hui" : "Today";
    const x = new Date(d + "T12:00:00");
    return x.toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short" });
  };
  const chips = [today, ...days.map((d) => d.day).filter((d) => d !== today)];
  const meta = (d: string) => days.find((x) => x.day === d);
  const changed = () => { loadRuns(); loadDays(); };

  return (
    <View style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 15, padding: 13, marginBottom: 12 }}>
      <Text style={{ color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.3, textTransform: "uppercase", marginBottom: 8 }}>
        {fr ? "Mes départs · clients et paiements" : "My departures · clients and payments"}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingBottom: 4 }}>
        {chips.map((d) => {
          const m = meta(d); const on = d === sel;
          return (
            <TouchableOpacity key={d} onPress={() => { setSel(d); setRuns(null); }} activeOpacity={0.8}
              style={{ paddingVertical: 7, paddingHorizontal: 11, borderRadius: 10, borderWidth: 1.5,
                borderColor: on ? Colors.accentWarm : Colors.border, backgroundColor: on ? Colors.accentWarm : Colors.card }}>
              <Text style={{ fontWeight: "800", fontSize: 12.5, color: on ? "#fff" : Colors.t1 }}>{label(d)}</Text>
              {m && <Text style={{ fontSize: 10.5, fontWeight: "700", marginTop: 1, color: on ? "#fff" : m.owing ? Colors.yellow : Colors.t3 }}>
                {m.clients} {fr ? "client" : "client"}{m.clients > 1 ? "s" : ""}{m.owing ? ` · ${m.owing} ${fr ? "à encaisser" : "to collect"}` : ""}
              </Text>}
            </TouchableOpacity>);
        })}
      </ScrollView>

      {runs === null ? null : runs.length === 0 ? (
        <Text style={{ color: Colors.t3, fontSize: 12.5, marginTop: 10 }}>
          {fr ? "Aucun départ avec des clients ce jour-là." : "No departures with clients that day."}
        </Text>
      ) : runs.map((r) => (
        <View key={r.entry_ref} style={{ marginTop: 12 }}>
          <RunClients seats={r.seats} fr={fr} canCollect onChanged={changed}
            title={`${fr ? "Départ" : "Departed"} ${new Date(r.departed_at).toLocaleTimeString(fr ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit" })}${r.destination ? " → " + (getRegionName(r.destination) || r.destination) : ""}`} />
          {r.seats.length === 0 && <Text style={{ color: Colors.t2, fontSize: 12.5, fontWeight: "700" }}>
            {fr ? "Départ" : "Departed"} {new Date(r.departed_at).toLocaleTimeString(fr ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit" })}
            <Text style={{ color: Colors.t3, fontWeight: "400" }}> · {fr ? "aucun client inscrit sur la feuille" : "no clients on the sheet"}</Text></Text>}
          <Text style={{ color: Colors.t2, fontSize: 11.5, marginTop: 6 }}>
            {fr ? "Payé" : "Paid"} {money(r.gross_cents)}
            {r.driver_collected_cents ? ` · ${fr ? "gardé par vous" : "kept by you"} ${money(r.driver_collected_cents)}` : ""}
            {` · ${fr ? "versement LoadQ" : "LoadQ payout"} ${money(r.net_cents)}`}
          </Text>
        </View>
      ))}
    </View>
  );
});
