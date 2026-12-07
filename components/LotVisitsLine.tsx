// Today's arrival / departure at the lot, from this phone's GPS (loadq_my_lot_visits, 2026-11-29).
// Shown on "Mon chargement" so the driver sees the same times the writers' sheet shows.
import { useEffect, useState } from "react";
import { View, Text } from "react-native";
import { MapPin } from "lucide-react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import { useStrings } from "../hooks/useStrings";

type Visit = { zone_id: string; zone: string | null; arrived: string; left: string | null };

export default function LotVisitsLine() {
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [today, setToday] = useState<Visit[]>([]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { data } = await supabase.rpc("loadq_my_lot_visits", { p_days: 1 });
        const day = new Date().toDateString();
        if (alive) setToday(((data as Visit[]) ?? []).filter((v) => new Date(v.arrived).toDateString() === day));
      } catch { /* nothing to show */ }
    };
    load();
    const iv = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  if (!today.length) return null;
  const hm = (x: string) => new Date(x).toLocaleTimeString(fr ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit" });
  return (
    <View style={{ backgroundColor: Colors.card, borderRadius: 12, borderWidth: 0.5, borderColor: Colors.border, padding: 12, marginBottom: 12, gap: 4 }}>
      {today.map((v, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <MapPin size={15} color={Colors.t2} />
          <Text style={{ color: Colors.t1, fontSize: 13, flex: 1 }}>
            <Text style={{ fontWeight: "800" }}>{v.zone ?? v.zone_id}</Text>
            {fr ? " · arrivé " : " · arrived "}{hm(v.arrived)}
            {v.left ? (fr ? " · parti " : " · left ") + hm(v.left) : (fr ? " · sur place" : " · on site")}
          </Text>
        </View>
      ))}
    </View>
  );
}
