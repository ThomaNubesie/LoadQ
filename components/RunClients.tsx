// LoadQ — a car's clients and how each paid (2026-12-06). Used under the seats in My Loading
// (the car now loading, and runs that left today) and in Departure history.
// A car may leave with clients still owing; the driver collects on the way and taps « Reçu »,
// which records the money as held by the driver (loadq_seat_driver_collected) — their LoadQ
// payout goes down by the same amount.
import { useState } from "react";
import { View, Text, TouchableOpacity, Alert, Linking } from "react-native";
import { Colors } from "../constants/colors";
import { supabase } from "../services/supabase";

export type RunSeat = {
  id: string; seat_no: number; name: string | null; phone: string | null; kind?: string | null;
  recipient_name?: string | null; recipient_phone?: string | null;
  status: "awaiting" | "paid" | string; method: string | null;
  pay_intent: "interac" | "cash" | null; to_driver: boolean; fare_cents: number; reference: string;
};

const money = (c: number) => `${((c ?? 0) / 100).toFixed(2).replace(".", ",")} $`;

export function paidText(s: RunSeat, fr: boolean): string {
  if (s.status !== "paid") {
    const how = s.pay_intent === "cash" ? (fr ? "comptant" : "cash") : s.pay_intent === "interac" ? "Interac" : "?";
    return fr ? `Non payé · ${how}` : `Not paid · ${how}`;
  }
  if (s.method === "card") return fr ? "Payé · carte" : "Paid · card";
  if (s.method === "credit") return fr ? "Payé · crédit" : "Paid · credit";
  if (s.to_driver) return fr ? `Payé à vous · ${s.method === "cash" ? "comptant" : "Interac"}` : `Paid to you · ${s.method === "cash" ? "cash" : "Interac"}`;
  return fr ? `Payé à LoadQ · ${s.method === "cash" ? "comptant" : "Interac"}` : `Paid to LoadQ · ${s.method === "cash" ? "cash" : "Interac"}`;
}

export default function RunClients({ seats, fr, title, canCollect, onChanged, compact }: {
  seats: RunSeat[]; fr: boolean; title?: string; canCollect?: boolean; onChanged?: () => void; compact?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!seats.length) return null;
  const owing = seats.filter((s) => s.status !== "paid");

  const collect = (s: RunSeat) => {
    const m = s.pay_intent === "interac" ? "interac" : "cash";
    const who = s.name ?? (fr ? `place ${s.seat_no}` : `seat ${s.seat_no}`);
    Alert.alert(
      fr ? "Paiement reçu ?" : "Payment received?",
      fr ? `${who} vous a payé ${money(s.fare_cents)} ${m === "cash" ? "comptant" : "par Interac"} ?\n\nVous gardez cet argent : votre versement LoadQ baisse d'autant.`
         : `Did ${who} pay you ${money(s.fare_cents)} ${m === "cash" ? "in cash" : "by Interac"}?\n\nYou keep this money: your LoadQ payout goes down by the same amount.`,
      [
        { text: fr ? "Annuler" : "Cancel", style: "cancel" },
        { text: fr ? "Oui, reçu" : "Yes, received", onPress: async () => {
          setBusy(s.id);
          const { data, error } = await supabase.rpc("loadq_seat_driver_collected", { p_seat: s.id, p_method: m });
          setBusy(null);
          if (error || !(data as any)?.ok) Alert.alert(fr ? "Erreur" : "Error", (data as any)?.error ?? error?.message ?? "");
          onChanged?.();
        } },
      ]);
  };

  return (
    <View style={{ marginTop: compact ? 8 : 0 }}>
      {!!title && (
        <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
          <Text style={{ flex: 1, color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.3, textTransform: "uppercase" }}>
            {title} · {seats.length}
          </Text>
          <Text style={{ fontSize: 11, fontWeight: "800", color: owing.length ? Colors.yellow : Colors.green }}>
            {owing.length
              ? (fr ? `${owing.length} à encaisser · ${money(owing.reduce((n, s) => n + s.fare_cents, 0))}` : `${owing.length} to collect · ${money(owing.reduce((n, s) => n + s.fare_cents, 0))}`)
              : (fr ? "tout payé" : "all paid")}
          </Text>
        </View>
      )}
      {seats.map((s) => {
        const paid = s.status === "paid";
        return (
          <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: compact ? 6 : 9, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center",
              backgroundColor: paid ? Colors.green + "22" : Colors.yellow + "22", borderWidth: 1, borderColor: paid ? Colors.green : Colors.yellow }}>
              <Text style={{ color: paid ? Colors.green : Colors.yellow, fontWeight: "800", fontSize: 11.5 }}>{s.seat_no}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: Colors.t1, fontSize: 13.5, fontWeight: "700" }} numberOfLines={1}>
                {s.name ?? (fr ? `Place ${s.seat_no}` : `Seat ${s.seat_no}`)}{s.kind === "parcel" ? (fr ? " · colis" : " · parcel") : ""}
              </Text>
              <Text style={{ color: paid ? Colors.green : Colors.yellow, fontSize: 11, fontWeight: "700", marginTop: 1 }}>
                {paidText(s, fr)} · {money(s.fare_cents)} · {s.reference}
              </Text>
              {/* A parcel is handed to someone other than the person who booked it.
                  loadq_seats_for_entry has always returned the recipient; without
                  this the driver carried a parcel with no idea who to look for. */}
              {s.kind === "parcel" && (s.recipient_name || s.recipient_phone) ? (
                <Text style={{ color: Colors.t2, fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                  {fr ? "Pour " : "For "}{s.recipient_name ?? "—"}
                  {s.recipient_phone ? ` · ${s.recipient_phone}` : ""}
                </Text>
              ) : null}
            </View>
            {(() => { const callNo = s.kind === "parcel" ? (s.recipient_phone ?? s.phone) : s.phone; return (
            !paid && !!callNo && (
              <TouchableOpacity onPress={() => Linking.openURL(`tel:${callNo}`)} hitSlop={8}
                style={{ borderRadius: 9, paddingVertical: 7, paddingHorizontal: 10, borderWidth: 1, borderColor: Colors.border }}>
                <Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 12 }}>☎</Text>
              </TouchableOpacity>
            )); })()}
            {!paid && canCollect && (
              <TouchableOpacity disabled={busy === s.id} onPress={() => collect(s)}
                style={{ backgroundColor: Colors.accent, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, opacity: busy === s.id ? 0.5 : 1 }}>
                <Text style={{ color: Colors.accentText, fontWeight: "800", fontSize: 12 }}>{fr ? "Reçu" : "Received"}</Text>
              </TouchableOpacity>
            )}
          </View>
        );
      })}
    </View>
  );
}
