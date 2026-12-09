// « Travail — quels jours » on a driver's profile in the app (Thomas, 2026-12-08: same block as the tablet profile).
// Days on a line, days with a departure, departures, weekday bars (Mon → Sun) and the last working days, over
// 30 days / 90 days / 12 months. Data: loadq_driver_work_pattern (admins and list writers; [] for anyone else).
import { memo, useEffect, useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";

type W = { days: number; departure_days: number; departures: number; dow: number[]; recent: string[] | null };

export default memo(function WorkPattern({ driverId, fr }: { driverId: string; fr: boolean }) {
  const [back, setBack] = useState(90);
  const [w, setW] = useState<W | null>(null);
  useEffect(() => {
    supabase.rpc("loadq_driver_work_pattern", { p_driver: driverId, p_days: back })
      .then(({ data }) => setW((data as any)?.ok ? (data as W) : null));
  }, [driverId, back]);
  if (!w) return null;

  const L = fr ? ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const PL = fr ? ["lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis", "dimanches"] : ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
  const max = Math.max(1, ...w.dow);
  const top = w.dow.map((n, i) => [n, i] as [number, number]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, 2);

  return (
    <View style={{ backgroundColor: Colors.card, borderRadius: 14, borderWidth: 1, borderColor: Colors.border, padding: 13, marginBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ flex: 1, color: Colors.t3, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 }}>{fr ? "TRAVAIL — QUELS JOURS" : "WORK — WHICH DAYS"}</Text>
        {[30, 90, 365].map((d) => (
          <TouchableOpacity key={d} onPress={() => setBack(d)} style={{ paddingVertical: 4, paddingHorizontal: 9, borderRadius: 7, backgroundColor: back === d ? Colors.t1 : Colors.cardAlt }}>
            <Text style={{ fontSize: 11.5, fontWeight: "800", color: back === d ? Colors.card : Colors.t2 }}>{d === 365 ? (fr ? "12 mois" : "12 mo") : `${d} ${fr ? "j" : "d"}`}</Text>
          </TouchableOpacity>))}
      </View>
      <Text style={{ color: Colors.t2, fontSize: 13, marginTop: 6, lineHeight: 18 }}>
        <Text style={{ fontWeight: "900", color: Colors.t1 }}>{w.days}</Text> {fr ? "jours sur une file" : "days on a line"} ·{" "}
        <Text style={{ fontWeight: "900", color: Colors.t1 }}>{w.departure_days}</Text> {fr ? "avec départ" : "with a departure"} · {w.departures} {fr ? "départs" : "departures"}
        {top.length > 0 ? ` · ${fr ? "surtout les" : "mostly"} ${top.map(([, i]) => PL[i]).join(fr ? " et " : " and ")}` : ""}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height: 84, marginTop: 10, gap: 6, borderBottomWidth: 1, borderBottomColor: Colors.border }}>
        {w.dow.map((n, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
            <Text style={{ fontSize: 11, fontWeight: "800", color: Colors.t1 }}>{n || ""}</Text>
            <View style={{ width: "70%", height: Math.max(n ? 6 : 2, (n / max) * 60), backgroundColor: n ? Colors.accentWarm : Colors.cardAlt, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
          </View>))}
      </View>
      <View style={{ flexDirection: "row", gap: 6, marginTop: 3 }}>
        {L.map((l) => <Text key={l} style={{ flex: 1, textAlign: "center", fontSize: 11, color: Colors.t3, fontWeight: "700" }}>{l}</Text>)}
      </View>
      {!!w.recent?.length && (
        <Text style={{ color: Colors.t3, fontSize: 11.5, marginTop: 8 }}>
          {fr ? "Derniers jours : " : "Recent days: "}{w.recent.slice(0, 8).map((d) =>
            new Date(d + "T12:00:00").toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short" })).join(" · ")}
        </Text>)}
    </View>
  );
});
