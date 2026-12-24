// Door-to-door, Uber-style (Thomas, 2026-12-20 — "it is very complicated … make it like uber"). Replaces the
// 12-field pickup-scheduled form. Three stages on one screen:
//   plan   — From / To (one address box each; the city comes from the address), day, time block + preferred time, seats
//   choose — a ride list with pictures and real prices (loadq-scheduled preview: shared + whole car, nothing saved)
//   pay    — the booking is created (same quote call as before) and the Interac details are shown
// Time blocks are kept as they were (Thomas: "keep"); whole car = the current calculated price.
import { useEffect, useMemo, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { ArrowLeft, Copy, Check, Clock } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { NETWORK_CITIES, networkCityLabel, cityFromAddress } from "../../constants/cities";
import { ScheduledAPI, ScheduledQuote, ScheduledPreview, TIME_BLOCKS } from "../../services/scheduled";
import { PassengersAPI } from "../../services/passengers";
import AddressAutocomplete from "../../components/AddressAutocomplete";
import { VanArt, LotArt, PeopleArt } from "../../components/LoadQArt";

const ORANGE = "#FF8A1A";
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAYS = Array.from({ length: 30 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; });
function blockSlots(block: string): string[] {
  const [a, b] = block.split("-").map((n) => parseInt(n, 10));
  const out: string[] = [];
  for (let h = a; h < b; h++) for (const m of [0, 30]) {
    const hr = h % 12 === 0 ? 12 : h % 12; const ap = h < 12 ? "AM" : "PM";
    out.push(`${hr}:${String(m).padStart(2, "0")} ${ap}`);
  }
  return out;
}
const shortAddr = (a: string) => a.split(",").slice(0, 2).join(",").trim();

type Choice = "share" | "whole";

export default function RideScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const money = (c: number) => fr ? `${(c / 100).toFixed(2).replace(".", ",")} $` : `$${(c / 100).toFixed(2)}`;
  const p = useLocalSearchParams<{ from?: string; to?: string; region?: string; edit_of?: string; home?: string; dropoff?: string; dest?: string; date?: string; block?: string; ptime?: string; ride?: string; seats?: string; later?: string }>();
  const editOf = p.edit_of ? String(p.edit_of) : null;

  const [from, setFrom] = useState(String(p.from ?? p.home ?? ""));
  const [fromOk, setFromOk] = useState(!!(p.from || p.home));
  const [to, setTo] = useState(String(p.to ?? p.dropoff ?? ""));
  const [toOk, setToOk] = useState(!!(p.to || p.dropoff));
  const [dest, setDest] = useState<string | null>(p.region ? String(p.region) : p.dest ? String(p.dest) : (p.to || p.dropoff) ? cityFromAddress(String(p.to ?? p.dropoff)) : null);
  const [day, setDay] = useState<Date>(() => {
    if (p.date && /^\d{4}-\d{2}-\d{2}$/.test(String(p.date))) { const d = new Date(String(p.date) + "T12:00:00"); if (!isNaN(d.getTime())) return d; }
    return DAYS[1];
  });
  const [block, setBlock] = useState<string | null>(p.block ? String(p.block) : null);
  const [pickupTime, setPickupTime] = useState(p.ptime ? String(p.ptime) : "");
  const [seats, setSeats] = useState(Math.max(1, parseInt(String(p.seats ?? "1"), 10) || 1));
  const [recent, setRecent] = useState<{ address: string; region: string | null }[]>([]);
  const [me, setMe] = useState<{ full_name?: string; phone?: string | null } | null>(null);

  const [stage, setStage] = useState<"plan" | "choose" | "pay">("plan");
  const [busy, setBusy] = useState(false);
  const [prev, setPrev] = useState<ScheduledPreview | null>(null);
  const [choice, setChoice] = useState<Choice>(p.ride === "whole" ? "whole" : "share");
  const [quote, setQuote] = useState<ScheduledQuote | null>(null);

  useEffect(() => {
    PassengersAPI.getMe().then((x) => setMe(x ? { full_name: x.full_name, phone: x.phone } : null));
    ScheduledAPI.places().then((pl) => {
      setRecent(pl.recent);
      if (!from && pl.last_pickup) { setFrom(pl.last_pickup); setFromOk(true); }
    });
  }, []);

  const dayLabel = (d: Date) => d.toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "short", month: "short", day: "numeric" });
  const blockLabel = (v: string | null) => { const b = TIME_BLOCKS.find((x) => x.value === v); return b ? (fr ? b.fr : b.en) : ""; };
  const recentForTo = useMemo(() => recent.filter((r) => r.address !== from).slice(0, 3), [recent, from]);

  async function seePrices() {
    if (!from.trim() || !to.trim()) return Alert.alert(fr ? "Votre trajet" : "Your ride", fr ? "Indiquez le départ et l'arrivée." : "Enter where from and where to.");
    if (!fromOk || !toOk) return Alert.alert(fr ? "Votre trajet" : "Your ride", fr ? "Choisissez chaque adresse dans les suggestions." : "Pick each address from the suggestions.");
    if (!dest) return Alert.alert(fr ? "Votre trajet" : "Your ride", fr ? "Choisissez la ville d'arrivée." : "Choose the destination city.");
    if (!block) return Alert.alert(fr ? "Votre trajet" : "Your ride", fr ? "Choisissez une plage horaire." : "Choose a time block.");
    if (!pickupTime) return Alert.alert(fr ? "Votre trajet" : "Your ride", fr ? "Choisissez une heure préférée." : "Choose a preferred time.");
    setBusy(true);
    const r = await ScheduledAPI.preview(from.trim(), to.trim(), dest, isoDate(day), seats);
    setBusy(false);
    if ("error" in r) return Alert.alert(fr ? "Votre trajet" : "Your ride", r.error);
    setPrev(r); setStage("choose");
  }

  async function book() {
    setBusy(true);
    const r = await ScheduledAPI.quote(from.trim(), to.trim(), dest!, isoDate(day), seats, block, { rideType: choice, pickupTime, name: me?.full_name, phone: me?.phone });
    setBusy(false);
    if ("error" in r) return Alert.alert(fr ? "Réservation" : "Booking", r.error);
    if (editOf) { try { await ScheduledAPI.cancel(editOf); } catch { /* ignore */ } }
    setQuote(r); setStage("pay");
  }

  async function copy(v: string) { await Clipboard.setStringAsync(v); Alert.alert(fr ? "Copié" : "Copied"); }
  const back = () => stage === "choose" ? setStage("plan") : stage === "pay" ? router.replace("/(passenger)/my-trip" as any) : router.back();

  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={back} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{stage === "plan" ? (fr ? "Planifier votre trajet" : "Plan your ride") : stage === "choose" ? (fr ? "Choisissez votre trajet" : "Choose a ride") : (fr ? "Réservé ✓" : "Booked ✓")}</Text>
        <View style={{ width: 22 }} />
      </View>

      {/* iOS lifts by the keyboard; Android resizes the window itself (same as vehicle-setup / pickup-scheduled). BrandHeader owns the top inset. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {stage === "plan" && (
            <>
              {/* From → To. Each marker sits in its own row so it stays level with its box when suggestions open. */}
              <View style={s.addrRow}>
                <View style={s.markCol}><View style={s.railDot} /></View>
                <View style={{ flex: 1 }}>
                  <AddressAutocomplete value={from} onChangeText={(v) => { setFrom(v); setFromOk(false); }} onResolved={() => setFromOk(true)}
                    placeholder={fr ? "Départ (votre porte)" : "From (your door)"} accent={ORANGE} leftIcon={false} inline />
                </View>
              </View>
              <View style={[s.addrRow, { marginTop: 8 }]}>
                <View style={s.markCol}><View style={s.railSq} /></View>
                <View style={{ flex: 1 }}>
                  <AddressAutocomplete value={to} onChangeText={(v) => { setTo(v); setToOk(false); }}
                    onResolved={(d) => { setToOk(true); const c = cityFromAddress(d.formatted_address); if (c) setDest(c); }}
                    placeholder={fr ? "Où allez-vous ?" : "Where to?"} accent={ORANGE} leftIcon={false} inline />
                </View>
              </View>

              {!to.trim() && recentForTo.length > 0 && (
                <View style={{ marginTop: 6 }}>
                  {recentForTo.map((r) => (
                    <TouchableOpacity key={r.address} style={s.recent} activeOpacity={0.8}
                      onPress={() => { setTo(r.address); setToOk(true); setDest(r.region ?? cityFromAddress(r.address)); }}>
                      <View style={s.recentIc}><Clock size={15} color={Colors.t1} /></View>
                      <View style={{ flex: 1 }}><Text style={s.recentT} numberOfLines={1}>{shortAddr(r.address)}</Text><Text style={s.recentS} numberOfLines={1}>{r.address}</Text></View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {toOk && !dest && (
                <>
                  <Text style={s.label}>{fr ? "Ville d'arrivée" : "Destination city"}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
                    {NETWORK_CITIES.map((c) => (
                      <TouchableOpacity key={c.code} style={s.chip} onPress={() => setDest(c.code)}><Text style={s.chipT}>{c.label}</Text></TouchableOpacity>
                    ))}
                  </ScrollView>
                </>
              )}
              {toOk && !!dest && <Text style={s.ok}>✓ {fr ? "Arrivée à" : "Arriving in"} {networkCityLabel(dest)}  <Text style={s.change} onPress={() => setDest(null)}>{fr ? "changer" : "change"}</Text></Text>}

              <Text style={s.label}>{fr ? "Quel jour ?" : "Which day?"}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
                {DAYS.map((d, i) => {
                  const on = isoDate(d) === isoDate(day);
                  const lbl = i === 0 ? (fr ? "Aujourd'hui" : "Today") : i === 1 ? (fr ? "Demain" : "Tomorrow") : dayLabel(d);
                  return <TouchableOpacity key={i} style={[s.chip, on && s.chipOn]} onPress={() => setDay(d)}><Text style={[s.chipT, on && s.chipTOn]}>{lbl}</Text></TouchableOpacity>;
                })}
              </ScrollView>

              <Text style={s.label}>{fr ? "Plage horaire" : "Time block"}</Text>
              <View style={s.blocks}>
                {TIME_BLOCKS.map((b) => {
                  const on = block === b.value;
                  return <TouchableOpacity key={b.value} style={[s.block, on && s.chipOn]} onPress={() => { setBlock(b.value); setPickupTime(""); }}><Text style={[s.chipT, on && s.chipTOn]}>{fr ? b.fr : b.en}</Text></TouchableOpacity>;
                })}
              </View>
              {block && (
                <>
                  <Text style={s.label}>{fr ? "Heure préférée (vue par le chauffeur)" : "Preferred time (shown to the driver)"}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
                    {blockSlots(block).map((slot) => {
                      const on = pickupTime === slot;
                      return <TouchableOpacity key={slot} style={[s.chip, on && s.chipOn]} onPress={() => setPickupTime(slot)}><Text style={[s.chipT, on && s.chipTOn]}>{slot}</Text></TouchableOpacity>;
                    })}
                  </ScrollView>
                </>
              )}

              <View style={s.seatsRow}>
                <View style={{ flex: 1 }}><Text style={s.seatsT}>{fr ? "Places" : "Seats"}</Text><Text style={s.recentS}>{fr ? "Pour un trajet partagé" : "For a shared ride"}</Text></View>
                <TouchableOpacity style={s.rnd} onPress={() => setSeats((n) => Math.max(1, n - 1))} disabled={seats <= 1}><Text style={[s.rndT, seats <= 1 && { color: Colors.t3 }]}>−</Text></TouchableOpacity>
                <Text style={s.cnt}>{seats}</Text>
                <TouchableOpacity style={s.rnd} onPress={() => setSeats((n) => Math.min(6, n + 1))} disabled={seats >= 6}><Text style={[s.rndT, seats >= 6 && { color: Colors.t3 }]}>+</Text></TouchableOpacity>
              </View>

              <TouchableOpacity style={[s.cta, busy && { opacity: 0.6 }]} onPress={seePrices} disabled={busy} activeOpacity={0.85}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaT}>{fr ? "Voir les prix" : "See prices"}</Text>}
              </TouchableOpacity>
            </>
          )}

          {stage === "choose" && prev && (
            <>
              <View style={s.sum}>
                <Text style={s.sumT} numberOfLines={1}>{shortAddr(from)} → {shortAddr(to)}</Text>
                <Text style={s.recentS}>{dayLabel(day)} · {blockLabel(block)} · {pickupTime}</Text>
              </View>

              <Option on={choice === "share"} onPress={() => setChoice("share")}
                art={<VanArt width={70} height={38} />} title={fr ? "Porte-à-porte" : "Door-to-door"} badge={fr ? "PARTAGÉ" : "SHARED"}
                line={<View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><PeopleArt /><Text style={s.optM}>{fr ? "d'autres peuvent embarquer" : "others may ride along"}</Text></View>}
                price={money(prev.share.subtotal_cents)} sub={`${prev.share.seats} ${fr ? (prev.share.seats > 1 ? "places" : "place") : (prev.share.seats > 1 ? "seats" : "seat")}`} />
              <Option on={choice === "whole"} onPress={() => setChoice("whole")}
                art={<VanArt width={70} height={38} />} title={fr ? "Voiture entière" : "Whole car"} badge={fr ? "PRIVÉE" : "PRIVATE"}
                line={<Text style={s.optM}>{fr ? `Seulement votre groupe · ${prev.whole.seats} places` : `Just your group · ${prev.whole.seats} seats`}</Text>}
                price={money(prev.whole.subtotal_cents)} sub={fr ? "toute la voiture" : "whole car"} />
              <Option on={false} onPress={() => router.push("/(passenger)/lot" as any)}
                art={<View style={{ width: 70, alignItems: "center" }}><LotArt size={38} /></View>} title={fr ? "Place à un stationnement" : "Seat from a lot"}
                line={<Text style={s.optM}>{fr ? "Rejoignez la voiture à un stationnement LoadQ" : "Meet the car at a LoadQ lot"}</Text>}
                price={fr ? "Voir ›" : "See ›"} sub={fr ? "voitures" : "cars"} />

              {/* 2026-12-24 (Thomas): the list shows the price before tax; the tax (HST 13 % from Ontario) and the
                  accessibility surcharge appear here, at the final choice, with the total. */}
              {(() => { const q = choice === "share" ? prev.share : prev.whole; const r = prev.tax_rate;
                const taxLbl = r === 0.13 ? (fr ? "TVH 13 %" : "HST 13%") : r === 0.15 ? (fr ? "TVH 15 %" : "HST 15%") : (fr ? "TPS + TVQ 14,975 %" : "GST + QST 14.975%");
                const rowS = { flexDirection: "row" as const, justifyContent: "space-between" as const, paddingVertical: 3 };
                return (
                  <View style={{ marginTop: 12, paddingHorizontal: 4 }}>
                    <View style={rowS}><Text style={s.recentS}>{fr ? "Sous-total" : "Subtotal"}</Text><Text style={s.optM}>{money(q.subtotal_cents)}</Text></View>
                    <View style={rowS}><Text style={s.recentS}>{taxLbl}</Text><Text style={s.optM}>{money(q.tax_cents)}</Text></View>
                    {(q.surcharge_cents ?? 0) > 0 && <View style={rowS}><Text style={s.recentS}>{fr ? "Supplément d'accessibilité" : "Accessibility surcharge"}</Text><Text style={s.optM}>{money(q.surcharge_cents ?? 0)}</Text></View>}
                    <View style={[rowS, { borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 4, paddingTop: 6 }]}><Text style={[s.optM, { fontWeight: "900" }]}>Total</Text><Text style={[s.optM, { fontWeight: "900" }]}>{money(q.total_cents)}</Text></View>
                  </View>); })()}
              <View style={s.payRow}><Text style={s.payT}>💳 Interac e-Transfer</Text></View>
              <TouchableOpacity style={[s.cta, busy && { opacity: 0.6 }]} onPress={book} disabled={busy} activeOpacity={0.85}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaT}>
                  {choice === "share" ? (fr ? "Choisir Porte-à-porte" : "Choose Door-to-door") : (fr ? "Choisir Voiture entière" : "Choose Whole car")} · {money(choice === "share" ? prev.share.total_cents : prev.whole.total_cents)}
                </Text>}
              </TouchableOpacity>
              <Text style={s.fine}>{fr ? "Payé à la réservation. Annulation 24 h+ = remboursement complet, sinon partiel." : "Paid at booking. Cancel 24h+ = full refund, otherwise partial."}</Text>
            </>
          )}

          {stage === "pay" && quote && (
            <>
              <View style={s.sum}>
                <Text style={s.sumT} numberOfLines={1}>{shortAddr(from)} → {shortAddr(to)}</Text>
                <Text style={s.recentS}>{dayLabel(day)} · {blockLabel(block)} · {pickupTime} · {quote.ride_type === "whole" ? (fr ? "voiture entière" : "whole car") : `${quote.seats} ${fr ? "place(s)" : "seat(s)"}`}</Text>
                <Text style={[s.sumT, { marginTop: 8, color: ORANGE }]}>{money(quote.total_cents)}</Text>
              </View>
              <View style={s.interac}>
                <Text style={s.interacLbl}>{fr ? "Payer par Interac" : "Pay by Interac"}</Text>
                <TouchableOpacity style={s.interacRow} onPress={() => copy(quote.interac_to)} activeOpacity={0.7}>
                  <Text style={s.interacVal}>{quote.interac_to}</Text><Copy size={15} color={Colors.t3} />
                </TouchableOpacity>
                <TouchableOpacity style={s.interacRow} onPress={() => copy(quote.pay_ref)} activeOpacity={0.7}>
                  <Text style={s.interacVal}>{fr ? "Réf. : " : "Ref: "}{quote.pay_ref}</Text><Copy size={15} color={Colors.t3} />
                </TouchableOpacity>
                <Text style={s.interacSub}>{fr ? "Mettez la référence dans le message du virement. Un chauffeur est choisi une fois le paiement reçu ; vous recevez alors sa voiture et l'heure." : "Put the reference in the e-Transfer message. A driver is chosen once payment clears; you then get their car and the time."}</Text>
              </View>
              <TouchableOpacity style={s.cta} onPress={() => router.replace("/(passenger)/my-trip" as any)} activeOpacity={0.85}>
                <Check size={17} color="#fff" /><Text style={s.ctaT}>  {fr ? "Terminé" : "Done"}</Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Option({ on, onPress, art, title, badge, line, price, sub }: { on: boolean; onPress: () => void; art: React.ReactNode; title: string; badge?: string; line: React.ReactNode; price: string; sub: string }) {
  return (
    <TouchableOpacity style={[s.opt, on && s.optOn]} onPress={onPress} activeOpacity={0.85}>
      {art}
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Text style={s.optT}>{title}</Text>
          {!!badge && <Text style={s.badge}>{badge}</Text>}
        </View>
        {line}
      </View>
      <View style={{ alignItems: "flex-end" }}><Text style={s.price}>{price}</Text><Text style={s.recentS}>{sub}</Text></View>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
  title: { color: Colors.t1, fontSize: 18, fontWeight: "900" },
  addrRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  markCol: { width: 12, height: 48, alignItems: "center", justifyContent: "center" },
  railDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.t1 },
  railSq: { width: 10, height: 10, backgroundColor: ORANGE },
  recent: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.border },
  recentIc: { width: 30, height: 30, borderRadius: 15, backgroundColor: Colors.surface, alignItems: "center", justifyContent: "center" },
  recentT: { color: Colors.t1, fontWeight: "800", fontSize: 13.5 },
  recentS: { color: Colors.t3, fontSize: 11.5, marginTop: 1 },
  ok: { color: Colors.green, fontSize: 12, fontWeight: "800", marginTop: 8 },
  change: { color: ORANGE, fontWeight: "800" },
  label: { color: Colors.t2, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 18, marginBottom: 8 },
  chip: { borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.t1, borderColor: Colors.t1 },
  chipT: { color: Colors.t1, fontWeight: "800", fontSize: 12.5 },
  chipTOn: { color: Colors.bg },
  blocks: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  block: { flexGrow: 1, flexBasis: "45%", borderRadius: 12, paddingVertical: 11, alignItems: "center", backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  seatsRow: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 18, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 13, padding: 12 },
  seatsT: { color: Colors.t1, fontWeight: "900", fontSize: 14 },
  rnd: { width: 34, height: 34, borderRadius: 17, backgroundColor: Colors.surface, alignItems: "center", justifyContent: "center" },
  rndT: { color: Colors.t1, fontSize: 20, fontWeight: "900" },
  cnt: { color: Colors.t1, fontSize: 17, fontWeight: "900", minWidth: 16, textAlign: "center" },
  cta: { flexDirection: "row", justifyContent: "center", alignItems: "center", backgroundColor: ORANGE, borderRadius: 13, paddingVertical: 15, marginTop: 20 },
  ctaT: { color: "#fff", fontWeight: "900", fontSize: 15.5 },
  fine: { color: Colors.t3, fontSize: 11, textAlign: "center", marginTop: 10, lineHeight: 16 },
  sum: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 13, marginBottom: 12 },
  sumT: { color: Colors.t1, fontWeight: "900", fontSize: 15 },
  opt: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 14, borderWidth: 2, borderColor: "transparent", marginBottom: 6, backgroundColor: Colors.card },
  optOn: { borderColor: Colors.t1 },
  optT: { color: Colors.t1, fontWeight: "900", fontSize: 14.5 },
  optM: { color: Colors.t2, fontSize: 11.5, marginTop: 2 },
  badge: { backgroundColor: "#FFF1E2", color: "#B85A00", fontSize: 9.5, fontWeight: "900", paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5, overflow: "hidden" },
  price: { color: Colors.t1, fontWeight: "900", fontSize: 15 },
  payRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 6 },
  payT: { color: Colors.t1, fontWeight: "800", fontSize: 13 },
  interac: { backgroundColor: Colors.card, borderWidth: 1, borderColor: ORANGE, borderRadius: 14, padding: 14 },
  interacLbl: { color: "#B85A00", fontSize: 9.5, fontWeight: "900", letterSpacing: 1.2, textTransform: "uppercase" },
  interacRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.surface, borderRadius: 10, padding: 12, marginTop: 8 },
  interacVal: { color: Colors.t1, fontSize: 14, fontWeight: "700" },
  interacSub: { color: Colors.t2, fontSize: 11.5, marginTop: 10, lineHeight: 16 },
});
