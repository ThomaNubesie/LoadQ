// « Équipe » in the app — same as the tablet (Thomas, 2026-12-08: "put it in the driver app too").
// Principal admin only (the server refuses anyone else). One day, 3 / 6 / 12 months, a calendar year, or a
// from–to range; staff who wrote the sheet and drivers who worked, one card per person.
// Data: loadq_day_people / loadq_period_people.
import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, TextInput, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { supabase } from "../../services/supabase";
import { useStrings } from "../../hooks/useStrings";

type Mode = "day" | "3" | "6" | "12" | "year" | "range";
const torontoDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const shift = (day: string, n: number) => { const d = new Date(day + "T12:00:00"); d.setDate(d.getDate() + n); return torontoDay(d); };
const money = (c: number) => `${((c ?? 0) / 100).toFixed(2).replace(".", ",")} $`;
const hm = (s: string | null) => (s ? new Date(s).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : "—");

export default function AdminTeamScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { lang } = useStrings(); const fr = lang === "fr";
  const today = torontoDay();
  const [mode, setMode] = useState<Mode>("day");
  const [day, setDay] = useState(today);
  const [year, setYear] = useState(new Date().getFullYear());
  const [from, setFrom] = useState(shift(today, -30)); const [to, setTo] = useState(today);
  const [tab, setTab] = useState<"staff" | "drivers">("staff");
  const [res, setRes] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Day-by-day breakdown of one person in a period (2026-12-08) — tap a card.
  const [openId, setOpenId] = useState<string | null>(null);
  // Who works on which weekday (2026-12-08): sort by a weekday — 0 = Monday … 6 = Sunday.
  const [sortDow, setSortDow] = useState<number | null>(null);
  const [days, setDays] = useState<Record<string, any[]>>({});

  const ago = (m: number) => { const d = new Date(); d.setMonth(d.getMonth() - m); return torontoDay(d); };
  const period: [string, string] | null = mode === "day" ? null
    : mode === "year" ? [`${year}-01-01`, `${year}-12-31` > today ? today : `${year}-12-31`]
    : mode === "range" ? [from, to] : [ago(Number(mode)), today];
  const valid = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

  useEffect(() => {
    if (period && (!valid(period[0]) || !valid(period[1]))) return;
    setRes(null); setErr(null); setOpenId(null); setDays({});
    const call = period
      ? supabase.rpc("loadq_period_people", { p_from: period[0], p_to: period[1] })
      : supabase.rpc("loadq_day_people", { p_day: day });
    call.then(({ data }) => {
      if (!(data as any)?.ok) return setErr((data as any)?.error === "lead_only"
        ? (fr ? "Réservé à l'administrateur principal." : "Principal admin only.") : (fr ? "Chargement impossible." : "Could not load."));
      setRes(data);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, day, year, from, to]);

  const toggle = async (kind: "staff" | "driver", id: string) => {
    if (!period) return;
    if (openId === id) return setOpenId(null);
    setOpenId(id);
    if (!days[id]) {
      const { data } = await supabase.rpc("loadq_person_days", { p_kind: kind, p_id: id, p_from: period[0], p_to: period[1] });
      setDays((m) => ({ ...m, [id]: (data as any)?.ok ? (data as any).days ?? [] : [] }));
    }
  };
  const dayLbl = (d: string) => new Date(d + "T12:00:00").toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short" });
  const Days = ({ id, kind }: { id: string; kind: "staff" | "driver" }) => openId !== id ? null : !days[id]
    ? <ActivityIndicator color={Colors.accent} style={{ marginTop: 8 }} />
    : <View style={{ marginTop: 10, borderTopWidth: 0.5, borderTopColor: Colors.border }}>
        {days[id].map((d: any) => (
          <View key={d.day} style={{ paddingVertical: 7, borderBottomWidth: 0.5, borderBottomColor: Colors.border }}>
            <Text style={{ fontSize: 12.5, fontWeight: "800", color: Colors.t1, textTransform: "capitalize" }}>{dayLbl(d.day)}</Text>
            <Text style={{ fontSize: 12, color: Colors.t2, marginTop: 1 }}>
              {kind === "staff"
                ? `${hm(d.first_at)} → ${hm(d.last_at)} · ${d.hours} h · ${d.actions} actions · ${d.departures} ${fr ? "départs" : "departures"}${d.cash_cents ? ` · ${fr ? "comptant" : "cash"} ${money(d.cash_cents)}` : ""}`
                : `${d.lots ?? "—"} · ${fr ? "arrivé" : "arrived"} ${hm(d.first_at)} · ${d.departures} ${fr ? "départ(s)" : "departure(s)"}${d.departed_at ? ` (${d.departed_at})` : ""}${d.avg_load_min != null ? ` · ${d.avg_load_min} min` : ""} · ${d.clients} clients · ${money(d.paid_cents)}${d.owing_cents ? ` · ${fr ? "non payé" : "owed"} ${money(d.owing_cents)}` : ""}`}
            </Text>
          </View>))}
        {days[id].length === 0 && <Text style={s.note}>{fr ? "Aucun jour." : "No days."}</Text>}
      </View>;
  const byDow = (l: any[]) => sortDow == null || !period ? l : [...l].sort((a, b) => (b.dow?.[sortDow] ?? 0) - (a.dow?.[sortDow] ?? 0));
  const staff: any[] = byDow(res?.staff ?? []); const drivers: any[] = byDow(res?.drivers ?? []);
  const DL = fr ? ["L", "M", "M", "J", "V", "S", "D"] : ["M", "T", "W", "T", "F", "S", "S"];
  const DowStrip = ({ dow }: { dow?: number[] }) => {
    if (!period || !dow) return null;
    const max = Math.max(1, ...dow);
    return (
      <View style={{ flexDirection: "row", gap: 4, marginTop: 8 }}>
        {dow.map((n, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center", borderRadius: 6, paddingVertical: 4,
            backgroundColor: n ? `rgba(255,138,26,${(0.18 + 0.82 * n / max).toFixed(2)})` : Colors.cardAlt,
            borderWidth: sortDow === i ? 2 : 0, borderColor: Colors.accentWarm }}>
            <Text style={{ fontSize: 9.5, fontWeight: "800", color: n / max > 0.6 ? "#fff" : Colors.t3 }}>{DL[i]}</Text>
            <Text style={{ fontSize: 12.5, fontWeight: "900", color: n / max > 0.6 ? "#fff" : n ? Colors.t1 : Colors.t3 }}>{n || "·"}</Text>
          </View>))}
      </View>);
  };
  const Chip = ({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) => (
    <TouchableOpacity onPress={onPress} style={[s.chip, on && s.chipOn]} activeOpacity={0.8}>
      <Text style={[s.chipTxt, on && { color: "#fff" }]}>{label}</Text>
    </TouchableOpacity>);
  const Stat = ({ k, v, warn }: { k: string; v: string | number; warn?: boolean }) => (
    <View style={{ minWidth: "30%" }}><Text style={s.k}>{k}</Text><Text style={[s.v, warn && { color: Colors.yellow }]}>{v}</Text></View>);

  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{fr ? "Équipe" : "Team"}</Text>
        <View style={{ width: 22 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {([["day", fr ? "Jour" : "Day"], ["3", fr ? "3 mois" : "3 months"], ["6", fr ? "6 mois" : "6 months"], ["12", fr ? "12 mois" : "12 months"],
               ["year", fr ? "Année" : "Year"], ["range", fr ? "Période" : "Range"]] as [Mode, string][]).map(([k, l]) =>
              <Chip key={k} on={mode === k} label={l} onPress={() => setMode(k)} />)}
          </ScrollView>

          {mode === "day" && (
            <View style={s.dayRow}>
              <TouchableOpacity onPress={() => setDay(shift(day, -1))} hitSlop={10}><ChevronLeft size={22} color={Colors.t1} /></TouchableOpacity>
              <Text style={s.dayTxt}>{new Date(day + "T12:00:00").toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</Text>
              <TouchableOpacity disabled={day >= today} onPress={() => setDay(shift(day, 1))} hitSlop={10} style={{ opacity: day >= today ? 0.3 : 1 }}>
                <ChevronRight size={22} color={Colors.t1} /></TouchableOpacity>
            </View>)}
          {mode === "year" && (
            <View style={{ flexDirection: "row", gap: 7, marginTop: 10 }}>
              {Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - i).map((y) => <Chip key={y} on={year === y} label={String(y)} onPress={() => setYear(y)} />)}
            </View>)}
          {mode === "range" && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
              <TextInput value={from} onChangeText={setFrom} placeholder="2026-09-01" placeholderTextColor={Colors.t3} style={s.input} autoCapitalize="none" />
              <Text style={{ color: Colors.t2 }}>→</Text>
              <TextInput value={to} onChangeText={setTo} placeholder={today} placeholderTextColor={Colors.t3} style={s.input} autoCapitalize="none" />
            </View>)}
          {period && <Text style={s.note}>{fr ? `Du ${period[0]} au ${period[1]} · un total par personne · tous les lots · touchez une carte pour le détail par jour` : `${period[0]} to ${period[1]} · one total per person · all lots · tap a card for each day`}</Text>}

          {period && (
            <View style={{ marginTop: 10 }}>
              <Text style={s.note}>{fr ? "Trier par jour de la semaine :" : "Sort by weekday:"}</Text>
              <View style={{ flexDirection: "row", gap: 5, marginTop: 5 }}>
                {(fr ? ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]).map((l, i) =>
                  <Chip key={l} on={sortDow === i} label={l} onPress={() => setSortDow(sortDow === i ? null : i)} />)}
              </View>
            </View>)}
          <View style={{ flexDirection: "row", gap: 7, marginTop: 12 }}>
            <Chip on={tab === "staff"} label={`${fr ? "Équipe" : "Staff"} · ${res ? staff.length : "…"}`} onPress={() => setTab("staff")} />
            <Chip on={tab === "drivers"} label={`${fr ? "Chauffeurs" : "Drivers"} · ${res ? drivers.length : "…"}`} onPress={() => setTab("drivers")} />
          </View>

          {err && <Text style={[s.note, { color: Colors.red }]}>{err}</Text>}
          {!err && !res && <ActivityIndicator color={Colors.accent} style={{ marginTop: 20 }} />}

          {res && tab === "staff" && staff.map((p) => (
            <TouchableOpacity key={p.id} style={s.card} activeOpacity={period ? 0.8 : 1} onPress={() => toggle("staff", p.id)}>
              <Text style={s.name}>{period ? (openId === p.id ? "▾ " : "▸ ") : ""}{p.name}</Text>
              <View style={s.stats}>
                {period ? <>
                  <Stat k={fr ? "Jours" : "Days"} v={p.days} /><Stat k={fr ? "Heures" : "Hours"} v={`${p.hours} h`} /><Stat k="Actions" v={p.actions} />
                  <Stat k={fr ? "Départs inscrits" : "Departures"} v={p.departures} /><Stat k={fr ? "Comptant reçu" : "Cash taken"} v={p.cash_cents ? money(p.cash_cents) : "—"} />
                  <Stat k={fr ? "Premier / dernier" : "First / last"} v={`${p.first_day?.slice(5)} → ${p.last_day?.slice(5)}`} />
                </> : <>
                  <Stat k={fr ? "Début" : "Start"} v={hm(p.first_at)} /><Stat k={fr ? "Fin" : "End"} v={hm(p.last_at)} /><Stat k="Actions" v={p.actions} />
                  <Stat k={fr ? "Départs inscrits" : "Departures"} v={p.departures} /><Stat k={fr ? "Comptant reçu" : "Cash taken"} v={p.cash_cents ? money(p.cash_cents) : "—"} />
                  <Stat k={fr ? "Lots" : "Lots"} v={p.lots ?? "—"} />
                </>}
              </View>
              <DowStrip dow={p.dow} />
              <Days id={p.id} kind="staff" />
            </TouchableOpacity>))}

          {res && tab === "drivers" && drivers.map((p) => (
            <TouchableOpacity key={p.id} style={s.card} activeOpacity={period ? 0.8 : 1} onPress={() => toggle("driver", p.id)}>
              <Text style={s.name}>{period ? (openId === p.id ? "▾ " : "▸ ") : ""}{p.name}</Text>
              <View style={s.stats}>
                {period ? <>
                  <Stat k={fr ? "Jours sur une file" : "Days on a line"} v={p.days} /><Stat k={fr ? "Jours avec départ" : "Days departed"} v={p.departure_days} />
                  <Stat k={fr ? "Départs" : "Departures"} v={p.departures} />
                </> : <>
                  <Stat k={fr ? "Arrivé" : "Arrived"} v={hm(p.first_at)} /><Stat k={fr ? "Départs" : "Departures"} v={p.departures} />
                  <Stat k={fr ? "Heures de départ" : "Departed at"} v={p.departed_at ?? "—"} />
                </>}
                <Stat k={fr ? "Chargement moyen" : "Avg loading"} v={p.avg_load_min != null ? `${p.avg_load_min} min` : "—"} />
                <Stat k={fr ? "Clients" : "Clients"} v={p.clients} /><Stat k={fr ? "Payé" : "Paid"} v={money(p.paid_cents)} />
                <Stat k={fr ? "Non payé" : "Owed"} v={p.owing_cents ? money(p.owing_cents) : "—"} warn={!!p.owing_cents} />
              </View>
              <DowStrip dow={p.dow} />
              <Days id={p.id} kind="driver" />
            </TouchableOpacity>))}
          {res && (tab === "staff" ? staff : drivers).length === 0 && <Text style={s.note}>{fr ? "Personne." : "Nobody."}</Text>}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 0.5, borderBottomColor: Colors.border },
  title: { fontSize: 17, fontWeight: "800", color: Colors.t1 },
  chip: { paddingVertical: 8, paddingHorizontal: 13, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.card },
  chipOn: { backgroundColor: Colors.t1, borderColor: Colors.t1 },
  chipTxt: { fontWeight: "800", fontSize: 13, color: Colors.t1 },
  dayRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, backgroundColor: Colors.card, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, padding: 10 },
  dayTxt: { fontWeight: "800", fontSize: 14, color: Colors.t1, textTransform: "capitalize" },
  input: { flex: 1, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 10, color: Colors.t1, fontSize: 14 },
  note: { fontSize: 12, color: Colors.t2, marginTop: 8 },
  card: { backgroundColor: Colors.card, borderRadius: 13, borderWidth: 1, borderColor: Colors.border, padding: 12, marginTop: 10 },
  name: { fontSize: 15, fontWeight: "800", color: Colors.t1 },
  stats: { flexDirection: "row", flexWrap: "wrap", rowGap: 8, columnGap: 10, marginTop: 8 },
  k: { fontSize: 10, fontWeight: "800", color: Colors.t3, letterSpacing: 0.3 },
  v: { fontSize: 14, fontWeight: "800", color: Colors.t1, marginTop: 1 },
});
