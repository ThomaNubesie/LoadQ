// "Places dans ma voiture" (2026-12-05, Thomas): the same seat list the writer sees on the tablet,
// on the driver's Mon chargement tab. A customer who chose Interac but pays later stays marked
// "Interac en attente" here and on the tablet until the driver taps "Interac reçu"
// (loadq_seat_mark_paid, which already allows the car's own driver to mark Interac).
import { memo, useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import ParcelInfo from "./ParcelInfo";
import { useStrings } from "../hooks/useStrings";

type Seat = { id: string; seat_no: number; name: string | null; status: "awaiting" | "paid"; method: string | null;
  fare_cents: number; reference: string; kind?: string | null; pay_intent?: string | null; to_driver?: boolean };

const money = (c: number, fr: boolean) => fr ? (c / 100).toFixed(2).replace(".", ",") + " $" : "$" + (c / 100).toFixed(2);

export const CarSeatsList = memo(function CarSeatsList({ entryId }: { entryId: string }) {
  const { t, lang } = useStrings();
  const fr = lang === "fr";
  const [seats, setSeats] = useState<Seat[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_seats_for_entry", { p_entry: entryId });
    if (data?.ok) setSeats(data.seats ?? []);
  }, [entryId]);
  // Only while My Loading is on screen (2026-12-08).
  useFocusEffect(useCallback(() => { load(); const iv = setInterval(load, 20000); return () => clearInterval(iv); }, [load]));

  const confirm = (s: Seat) => {
    Alert.alert(t("carSeatConfirmTitle"),
      t("carSeatConfirmBody", { amount: money(s.fare_cents, fr), name: s.name ?? `#${s.seat_no}`, ref: s.reference }),
      [{ text: t.cancel ?? "Annuler", style: "cancel" },
       { text: t("carSeatConfirmYes"), onPress: async () => {
          setBusy(s.id);
          await supabase.rpc("loadq_seat_mark_paid", { p_seat: s.id, p_method: "interac", p_reference: null });
          setBusy(null); load();
        } }]);
  };

  if (!seats.length) return null;
  return (
    <View style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 15, padding: 13, marginTop: 14 }}>
      <Text style={{ color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.3, textTransform: "uppercase", marginBottom: 4 }}>
        {t("carSeatsTitle")} · {seats.length}
      </Text>
      {seats.map((s) => {
        const waitInterac = s.status === "awaiting" && s.pay_intent === "interac";
        const waitCash = s.status === "awaiting" && s.pay_intent === "cash";
        const state = s.status === "paid" ? `${t("carSeatPaid")}${s.method ? " · " + (s.method === "cash" ? (fr ? "comptant" : "cash") : s.method === "credit" ? (fr ? "crédit" : "credit") : s.method === "card" ? (fr ? "carte" : "card") : "Interac") : ""}`
          : waitInterac ? t("carSeatInteracWait") : waitCash ? t("carSeatCashWait") : t("carSeatUnpaid");
        // Green = paid, yellow = not paid yet, whatever the method (2026-12-05, Thomas).
        const paid = s.status === "paid";
        const color = paid ? Colors.green : Colors.yellow;
        return (
          <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
            <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: paid ? Colors.green : Colors.yellow, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: paid ? "#fff" : "#2A2000", fontWeight: "800", fontSize: 12.5 }}>{s.seat_no}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ color: Colors.t1, fontSize: 13.5, fontWeight: "700", flexShrink: 1 }} numberOfLines={1}>{s.name ?? `#${s.seat_no}`}</Text>
                {s.kind === "parcel" && <Text style={{ color: "#fff", fontSize: 9, fontWeight: "800", backgroundColor: "#8A5A14", paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5 }}>{t("carSeatParcel")}</Text>}
              </View>
              <Text style={{ color, fontSize: 11, fontWeight: "700", marginTop: 1 }}>{state} · {money(s.fare_cents, fr)} · {s.reference}</Text>
              <ParcelInfo s={s as any} fr={fr} />
            </View>
            {waitInterac && s.to_driver && (
              <TouchableOpacity disabled={busy === s.id} onPress={() => confirm(s)}
                style={{ backgroundColor: Colors.accent, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, opacity: busy === s.id ? 0.5 : 1 }}>
                <Text style={{ color: Colors.accentText, fontWeight: "800", fontSize: 12 }}>{t("carSeatInteracBtn")}</Text>
              </TouchableOpacity>)}
          </View>
        );
      })}
    </View>
  );
});
