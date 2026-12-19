// « Notez votre voyage » — option C (Thomas, 2026-12-11). A bottom sheet on the passenger home that opens every time the app
// opens while a seat trip or a completed door-to-door trip (2026-12-19) of the last 14 days is unrated (server: loadq_my_unrated_seat_trips). Stars + quick words + Send
// (loadq_submit_review, kind 'seat', +250 pts). « Plus tard » closes it until the app is opened again.
import { useCallback, useEffect, useState } from "react";
import { Modal, View, Text, TouchableOpacity, Image, Pressable, StyleSheet, ActivityIndicator, AppState, TextInput, KeyboardAvoidingView, Platform } from "react-native";
import { tagsFor } from "../constants/reviewTags";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "../services/supabase";
import { useStrings } from "../hooks/useStrings";

type Trip = { id: string; kind?: "seat" | "scheduled"; departed_at: string | null; destination: string | null; origin: string | null;
  driver_first: string | null; driver_name: string | null; driver_photo: string | null };
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const ORANGE = "#FF8A1A", INK = "#15171C", FAINT = "#8A909C";

let laterThisLaunch = false;   // « Plus tard » holds until the app is opened again

export default function RateTripSheet() {
  const { t, lang } = useStrings();
  const fr = lang === "fr";
  const insets = useSafeAreaInsets();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [open, setOpen] = useState(false);
  const [stars, setStars] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_my_unrated_seat_trips");
    const list = (Array.isArray(data) ? data : []) as Trip[];
    setTrips(list);
    if (list.length && !laterThisLaunch) setOpen(true);
  }, []);
  useEffect(() => { load(); }, [load]);
  // back from the background = "the app opens again"
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") { laterThisLaunch = false; load(); } });
    return () => sub.remove();
  }, [load]);

  const trip = trips[0];
  if (!trip) return null;

  const later = () => { laterThisLaunch = true; setOpen(false); };
  const send = async () => {
    if (!stars) return setErr(fr ? "Touchez une étoile." : "Tap a star.");
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("loadq_submit_review", { p_trip_ref: trip.id, p_trip_kind: trip.kind ?? "seat", p_stars: stars, p_tags: tags, p_text: note.trim() || null });
    setBusy(false);
    if (error || !(data as any)?.ok) return setErr(fr ? "Envoi impossible, réessayez." : "Could not send, try again.");
    setStars(0); setTags([]); setNote("");
    const rest = trips.slice(1);
    setTrips(rest);
    if (!rest.length) setOpen(false);
  };

  const when = trip.departed_at ? new Date(trip.departed_at).toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short" }) : "";
  const route = `${trip.origin ?? ""} → ${DEST[trip.destination ?? ""] ?? trip.destination ?? ""}`;
  const name = trip.driver_first || trip.driver_name || (fr ? "votre chauffeur" : "your driver");
  const ini = (trip.driver_name ?? "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={later}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={insets.top}>
      <Pressable style={s.dim} onPress={later} />
      <View style={[s.sheet, { paddingBottom: 16 + insets.bottom }]}>
        <View style={s.grab} />
        <View style={s.head}>
          {trip.driver_photo ? <Image source={{ uri: trip.driver_photo }} style={s.av} />
            : <View style={[s.av, s.avTxt]}><Text style={{ color: "#fff", fontWeight: "800" }}>{ini}</Text></View>}
          <View style={{ flex: 1 }}>
            <Text style={s.title}>{fr ? `Notez ${name}` : `Rate ${name}`}</Text>
            <Text style={s.small}>{when} · {route}</Text>
          </View>
          <View style={s.bonus}><Text style={s.bonusTxt}>+250</Text></View>
        </View>
        <View style={s.stars}>
          {[1, 2, 3, 4, 5].map((n) => (
            <TouchableOpacity key={n} onPress={() => { if ((n <= 3) !== (stars > 0 && stars <= 3)) setTags([]); setStars(n); setErr(null); }} hitSlop={6} accessibilityLabel={`${n}`}>
              <Text style={[s.star, { color: n <= stars ? "#F5A623" : "#E3E6EB" }]}>★</Text>
            </TouchableOpacity>))}
        </View>
        <View style={s.chips}>
          {tagsFor(stars).map((k) => {
            const on = tags.includes(k);
            return (
              <TouchableOpacity key={k} onPress={() => setTags((a) => on ? a.filter((x) => x !== k) : [...a, k])}
                style={[s.chip, on && { backgroundColor: INK, borderColor: INK }]}>
                <Text style={[s.chipTxt, on && { color: "#fff" }]}>{(t as any)[`tag_${k}`] ?? k}</Text>
              </TouchableOpacity>);
          })}
        </View>
        <TextInput value={note} onChangeText={setNote} multiline maxLength={500}
          placeholder={fr ? "Un commentaire ? (facultatif)" : "Any comment? (optional)"} placeholderTextColor={FAINT}
          style={s.note} />
        {err && <Text style={s.err}>{err}</Text>}
        <TouchableOpacity onPress={send} disabled={busy} style={[s.send, !stars && { opacity: .55 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.sendTxt}>{fr ? "Envoyer" : "Send"}</Text>}
        </TouchableOpacity>
        <TouchableOpacity onPress={later} style={{ paddingVertical: 10 }}>
          <Text style={s.later}>{fr ? "Plus tard" : "Later"}{trips.length > 1 ? (fr ? ` · ${trips.length - 1} autre${trips.length > 2 ? "s" : ""} à noter` : ` · ${trips.length - 1} more to rate`) : ""}</Text>
        </TouchableOpacity>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: "rgba(21,23,28,.35)" },
  sheet: { backgroundColor: "#fff", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 10 },
  grab: { width: 40, height: 4, borderRadius: 3, backgroundColor: "#D5DAE1", alignSelf: "center", marginBottom: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  av: { width: 46, height: 46, borderRadius: 23 },
  avTxt: { backgroundColor: "#2A2E36", alignItems: "center", justifyContent: "center" },
  title: { fontSize: 17, fontWeight: "800", color: INK },
  small: { fontSize: 13, color: "#4A5260", marginTop: 2 },
  bonus: { backgroundColor: ORANGE, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  bonusTxt: { color: "#fff", fontWeight: "900", fontSize: 12.5 },
  stars: { flexDirection: "row", justifyContent: "center", gap: 10, marginTop: 14 },
  star: { fontSize: 40 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 12, justifyContent: "center" },
  chip: { borderWidth: 1, borderColor: "#D5DAE1", borderRadius: 16, paddingHorizontal: 11, paddingVertical: 6 },
  chipTxt: { fontSize: 13, fontWeight: "700", color: INK },
  note: { borderWidth: 1, borderColor: "#D5DAE1", borderRadius: 12, padding: 11, minHeight: 60, maxHeight: 110, fontSize: 14.5, color: INK, marginTop: 12, textAlignVertical: "top" },
  err: { color: "#C62828", textAlign: "center", marginTop: 8, fontWeight: "700" },
  send: { backgroundColor: ORANGE, borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 14 },
  sendTxt: { color: "#fff", fontWeight: "900", fontSize: 16 },
  later: { textAlign: "center", color: FAINT, fontSize: 13.5, fontWeight: "600" },
});
