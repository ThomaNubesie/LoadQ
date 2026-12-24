// Send a parcel from the app (Thomas, 2026-12-20; mockup ~/Downloads/loadq-client-parcel-uber-style.html).
//   1 where  — the lot where it is dropped, delivered to an address or a LoadQ lot, the recipient
//   2 about  — size (pictures), note, who pays, how; the price is shown live (lot: 30/50/75 $; address: Kolis price)
//   3 code   — the drop-off code the writer types on the tablet; everything is already filled in there
// Nothing is paid in the app: payment happens at the drop-off, as today.
import { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, TextInput, ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Linking } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Check, Navigation } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { useZones } from "../../hooks/useZones";
import { NETWORK_CITIES, networkCityLabel, cityFromAddress } from "../../constants/cities";
import { tryGetUserLocation } from "../../utils/gpsTimeout";
import { PassengerBoardAPI } from "../../services/passengerBoard";
import { ParcelsAPI, ParcelSize } from "../../services/parcels";
import { supabase } from "../../services/supabase";
import AddressAutocomplete from "../../components/AddressAutocomplete";
import { ParcelArt, VanArt, PersonArt, EnvelopeArt, BigBoxArt, LotArt } from "../../components/LoadQArt";

const ORANGE = "#FF8A1A";
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export default function ParcelScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const money = (c: number) => fr ? `${(c / 100).toFixed(2).replace(".", ",")} $` : `$${(c / 100).toFixed(2)}`;
  const { zones } = useZones();
  const active = useMemo(() => zones.filter((z: any) => z.is_active !== false), [zones]);

  const [stage, setStage] = useState<"where" | "about" | "code">("where");
  const [fromZone, setFromZone] = useState<string | null>(null);
  const [toKind, setToKind] = useState<"address" | "lot">("address");
  const [toAddr, setToAddr] = useState(""); const [toOk, setToOk] = useState(false);
  const [toCity, setToCity] = useState<string | null>(null);
  const [toZone, setToZone] = useState<string | null>(null);
  const [rName, setRName] = useState(""); const [rPhone, setRPhone] = useState(""); const [rEmail, setREmail] = useState("");
  const [size, setSize] = useState<ParcelSize>("box");
  const [note, setNote] = useState("");
  const [payer, setPayer] = useState<"sender" | "recipient" | "split">("sender");
  const [method, setMethod] = useState<"interac" | "cash">("interac");
  const [price, setPrice] = useState<{ cents: number; source: string } | null>(null);
  const [priceErr, setPriceErr] = useState(false);
  // 2026-12-24 (Thomas): at the final step the parcel shows rate + HST 13 % + accessibility surcharge = total —
  // the same amounts the server adds when the parcel is put in a car (loadq_parcel_booking_attach).
  const [hst, setHst] = useState(0);
  const [sur, setSur] = useState(0);
  const [taxLbl, setTaxLbl] = useState<{ fr: string; en: string }>({ fr: "TVH 13 %", en: "HST 13%" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ code: string; price_cents: number } | null>(null);
  const phoneRef = useRef<TextInput>(null); const emailRef = useRef<TextInput>(null);

  // Default drop-off lot: the nearest one (GPS), else the first lot.
  useEffect(() => {
    let alive = true;
    (async () => {
      const loc = await tryGetUserLocation(4000);
      if (loc) { const n = await PassengerBoardAPI.nearestZone(loc.coords.latitude, loc.coords.longitude); if (alive && n?.id) { setFromZone((p) => p ?? n.id); return; } }
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!fromZone && active[0]) setFromZone(active[0].id); }, [active, fromZone]);

  const from = active.find((z) => z.id === fromZone) ?? null;
  const toLots = active.filter((z) => from && z.region !== from.region);
  const toLot = active.find((z) => z.id === toZone) ?? null;

  // Live price on the "about" step.
  useEffect(() => {
    if (stage !== "about" || !fromZone) return;
    let alive = true; setPrice(null); setPriceErr(false);
    ParcelsAPI.price(fromZone, toKind === "lot" ? toZone : null, toKind === "address" ? toCity : null, size).then((r) => {
      if (!alive) return;
      if (r.ok) setPrice({ cents: r.price_cents, source: r.source }); else setPriceErr(true);
    });
    return () => { alive = false; };
  }, [stage, fromZone, toKind, toZone, toCity, size]);
  useEffect(() => { supabase.rpc("loadq__pax_surcharge_cents").then(({ data }) => setSur(typeof data === "number" ? data : 0)); }, []);
  useEffect(() => {
    if (!price?.cents || !fromZone) { setHst(0); return; }
    // origin rate of the drop-off lot (2026-12-24): Ontario 13 %, Québec 14,975 %, Moncton 15 %
    supabase.rpc("loadq_tax_for", { p_zone: fromZone, p_base: price.cents }).then(({ data }) => {
      setHst(typeof data?.tax_cents === "number" ? data.tax_cents : 0);
      if (data?.label_fr) setTaxLbl({ fr: data.label_fr, en: data.label_en });
    });
  }, [price?.cents, fromZone]);
  const total = (c: number) => c + hst + sur;

  function next() {
    const T = fr ? "Envoyer un colis" : "Send a parcel";
    if (!fromZone) return Alert.alert(T, fr ? "Choisissez où vous déposez le colis." : "Choose where you drop the parcel.");
    if (toKind === "address") {
      if (!toAddr.trim() || !toOk) return Alert.alert(T, fr ? "Choisissez l'adresse de livraison dans les suggestions." : "Pick the delivery address from the suggestions.");
      if (!toCity) return Alert.alert(T, fr ? "Choisissez la ville de livraison." : "Choose the delivery city.");
    } else if (!toZone) return Alert.alert(T, fr ? "Choisissez le stationnement d'arrivée." : "Choose the arrival lot.");
    if (!rName.trim()) return Alert.alert(T, fr ? "Le nom du destinataire." : "The recipient's name.");
    if (rPhone.replace(/\D/g, "").length < 10) return Alert.alert(T, fr ? "Le téléphone du destinataire (10 chiffres)." : "The recipient's phone (10 digits).");
    if (rEmail.trim() && !EMAIL_RE.test(rEmail.trim())) return Alert.alert(T, fr ? "Courriel invalide." : "Invalid email.");
    setStage("about");
  }

  async function book() {
    if (!fromZone || !price) return;
    setBusy(true);
    const r = await ParcelsAPI.book({ fromZone, toZone: toKind === "lot" ? toZone : null, toAddress: toKind === "address" ? toAddr.trim() : null,
      toCity: toKind === "address" ? toCity : null, recipientName: rName.trim(), recipientPhone: rPhone.trim(), recipientEmail: rEmail.trim(),
      size, note: note.trim(), payer, payMethod: method });
    setBusy(false);
    if (!r.ok) return Alert.alert(fr ? "Colis" : "Parcel", r.error === "too_many_open" ? (fr ? "Vous avez déjà 5 colis en attente de dépôt." : "You already have 5 parcels waiting to be dropped off.") : (fr ? "La réservation n'a pas fonctionné, réessayez." : "The booking didn't go through, try again."));
    setDone({ code: r.code, price_cents: r.price_cents }); setStage("code");
  }

  const back = () => stage === "about" ? setStage("where") : stage === "code" ? router.replace("/(passenger)/my-trip" as any) : router.back();
  const sizeLabel = (s: ParcelSize) => s === "envelope" ? (fr ? "Enveloppe" : "Envelope") : s === "box" ? (fr ? "Boîte" : "Box") : (fr ? "Grand" : "Large");
  const payerLabel = (p: string) => p === "sender" ? (fr ? "Moi" : "Me") : p === "recipient" ? (fr ? "Le destinataire" : "Recipient") : (fr ? "Partagé" : "Split");
  const openMaps = () => { if (from) Linking.openURL(Platform.OS === "ios" ? `http://maps.apple.com/?daddr=${from.latitude},${from.longitude}` : `geo:0,0?q=${from.latitude},${from.longitude}(${encodeURIComponent(from.name)})`); };

  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={back} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{stage === "where" ? (fr ? "Envoyer un colis" : "Send a parcel") : stage === "about" ? (fr ? "Le colis" : "About the parcel") : (fr ? "Colis réservé ✓" : "Parcel booked ✓")}</Text>
        <View style={{ width: 22 }} />
      </View>

      {/* iOS lifts by the keyboard; Android resizes the window itself. BrandHeader owns the top inset. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {stage === "where" && (
            <>
              <View style={s.hero}><ParcelArt size={54} /><VanArt width={92} height={50} /><PersonArt size={42} /></View>
              <Text style={s.lead}>{fr ? "Un chauffeur LoadQ l'emporte sur son trajet." : "A LoadQ driver takes it on their trip."}</Text>

              <Text style={s.label}>{fr ? "Je le dépose à" : "I drop it at"}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }} keyboardShouldPersistTaps="handled">
                {active.map((z) => {
                  const on = z.id === fromZone;
                  return <TouchableOpacity key={z.id} style={[s.chip, on && s.chipOn]} onPress={() => { setFromZone(z.id); if (toZone && active.find((x) => x.id === toZone)?.region === z.region) setToZone(null); }}>
                    <Text style={[s.chipT, on && s.chipTOn]}>{z.name}</Text></TouchableOpacity>;
                })}
              </ScrollView>

              <Text style={s.label}>{fr ? "Livré à" : "Delivered to"}</Text>
              <View style={s.seg}>
                {(["address", "lot"] as const).map((k) => (
                  <TouchableOpacity key={k} style={[s.segI, toKind === k && s.segOn]} onPress={() => setToKind(k)} activeOpacity={0.85}>
                    <Text style={[s.segT, toKind === k && s.segTOn]}>{k === "address" ? (fr ? "Une adresse" : "An address") : (fr ? "Un stationnement LoadQ" : "A LoadQ lot")}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {toKind === "address" ? (
                <>
                  <AddressAutocomplete value={toAddr} onChangeText={(v) => { setToAddr(v); setToOk(false); }}
                    onResolved={(d) => { setToOk(true); setToCity(cityFromAddress(d.formatted_address)); }}
                    placeholder={fr ? "Adresse de livraison" : "Delivery address"} accent={ORANGE} inline />
                  {toOk && !toCity && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, marginTop: 8 }} keyboardShouldPersistTaps="handled">
                      {NETWORK_CITIES.map((c) => <TouchableOpacity key={c.code} style={s.chip} onPress={() => setToCity(c.code)}><Text style={s.chipT}>{c.label}</Text></TouchableOpacity>)}
                    </ScrollView>
                  )}
                  {toOk && !!toCity && <Text style={s.ok}>✓ {networkCityLabel(toCity)}  <Text style={s.change} onPress={() => setToCity(null)}>{fr ? "changer" : "change"}</Text></Text>}
                </>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }} keyboardShouldPersistTaps="handled">
                  {toLots.map((z) => {
                    const on = z.id === toZone;
                    return <TouchableOpacity key={z.id} style={[s.chip, on && s.chipOn]} onPress={() => setToZone(z.id)}><Text style={[s.chipT, on && s.chipTOn]}>{z.name}</Text></TouchableOpacity>;
                  })}
                </ScrollView>
              )}

              <Text style={s.label}>{fr ? "Destinataire" : "Recipient"}</Text>
              <TextInput style={s.input} value={rName} onChangeText={setRName} placeholder={fr ? "Nom" : "Name"} placeholderTextColor={Colors.t3}
                autoCapitalize="words" autoCorrect={false} returnKeyType="next" onSubmitEditing={() => phoneRef.current?.focus()} blurOnSubmit={false} />
              <TextInput ref={phoneRef} style={[s.input, { marginTop: 8 }]} value={rPhone} onChangeText={setRPhone} placeholder={fr ? "Téléphone" : "Phone"} placeholderTextColor={Colors.t3}
                keyboardType="phone-pad" textContentType="telephoneNumber" returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} blurOnSubmit={false} />
              <TextInput ref={emailRef} style={[s.input, { marginTop: 8 }]} value={rEmail} onChangeText={setREmail} placeholder={fr ? "Courriel (facultatif, pour le reçu)" : "Email (optional, for the receipt)"} placeholderTextColor={Colors.t3}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" returnKeyType="done" />

              <TouchableOpacity style={s.cta} onPress={next} activeOpacity={0.85}><Text style={s.ctaT}>{fr ? "Suivant" : "Next"}</Text></TouchableOpacity>
            </>
          )}

          {stage === "about" && (
            <>
              <Text style={s.label}>{fr ? "Taille" : "Size"}</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {([["envelope", <EnvelopeArt key="e" size={42} />, fr ? "papiers, documents" : "papers, documents"],
                   ["box", <ParcelArt key="b" size={42} />, fr ? "tient sur un siège" : "fits on a seat"],
                   ["large", <BigBoxArt key="l" size={42} />, fr ? "taille valise" : "suitcase size"]] as [ParcelSize, React.ReactNode, string][]).map(([k, art, sub]) => (
                  <TouchableOpacity key={k} style={[s.size, size === k && s.sizeOn]} onPress={() => setSize(k)} activeOpacity={0.85}>
                    {art}
                    <Text style={s.sizeT}>{sizeLabel(k)}</Text>
                    <Text style={s.sizeS} numberOfLines={2}>{sub}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={s.label}>{fr ? "Note pour le chauffeur (facultatif)" : "Note for the driver (optional)"}</Text>
              <TextInput style={[s.input, { minHeight: 70, textAlignVertical: "top", paddingTop: 12 }]} value={note} onChangeText={setNote} multiline maxLength={300}
                placeholder={fr ? "Ex. fragile, garder debout" : "E.g. fragile, keep upright"} placeholderTextColor={Colors.t3} />

              <Text style={s.label}>{fr ? "Qui paie ?" : "Who pays?"}</Text>
              <View style={{ flexDirection: "row", gap: 7 }}>
                {(["sender", "recipient", "split"] as const).map((p) => (
                  <TouchableOpacity key={p} style={[s.chip, { flex: 1, alignItems: "center" }, payer === p && s.chipOn]} onPress={() => setPayer(p)}><Text style={[s.chipT, payer === p && s.chipTOn]}>{payerLabel(p)}</Text></TouchableOpacity>
                ))}
              </View>
              <Text style={s.label}>{fr ? "Paiement au dépôt" : "Payment at drop-off"}</Text>
              <View style={{ flexDirection: "row", gap: 7 }}>
                {/* No cash (City PTC licence, 2026-12-20): Interac only */}
                {(["interac"] as const).map((m) => (
                  <TouchableOpacity key={m} style={[s.chip, { flex: 1, alignItems: "center" }, method === m && s.chipOn]} onPress={() => setMethod(m)}><Text style={[s.chipT, method === m && s.chipTOn]}>{m === "interac" ? "Interac" : (fr ? "Comptant" : "Cash")}</Text></TouchableOpacity>
                ))}
              </View>

              <View style={s.priceBox}>
                <View style={{ flex: 1 }}>
                  <Text style={s.priceK}>{fr ? "Prix" : "Price"}</Text>
                  <Text style={s.priceS}>{toKind === "lot" ? (fr ? `${sizeLabel(size)} · stationnement à stationnement` : `${sizeLabel(size)} · lot to lot`) : (fr ? `${sizeLabel(size)} · livré à l'adresse` : `${sizeLabel(size)} · delivered to the address`)}</Text>
                </View>
                {price ? <Text style={s.priceV}>{money(price.cents)}</Text> : priceErr ? <Text style={s.priceS}>{fr ? "indisponible" : "unavailable"}</Text> : <ActivityIndicator color={ORANGE} />}
              </View>
              {price && (hst > 0 || sur > 0) && (
                <View style={s.bd}>
                  {hst > 0 && <View style={s.bdRow}><Text style={s.bdK}>{fr ? taxLbl.fr : taxLbl.en}</Text><Text style={s.bdV}>{money(hst)}</Text></View>}
                  {sur > 0 && <View style={s.bdRow}><Text style={s.bdK}>{fr ? "Supplément d'accessibilité" : "Accessibility surcharge"}</Text><Text style={s.bdV}>{money(sur)}</Text></View>}
                  <View style={[s.bdRow, { borderTopWidth: 1, borderTopColor: Colors.border, paddingTop: 7, marginTop: 3 }]}>
                    <Text style={[s.bdK, { fontWeight: "900", color: Colors.t1 }]}>Total</Text><Text style={[s.bdV, { fontSize: 16 }]}>{money(total(price.cents))}</Text></View>
                </View>)}

              <TouchableOpacity style={[s.cta, (busy || !price) && { opacity: 0.55 }]} onPress={book} disabled={busy || !price} activeOpacity={0.85}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaT}>{fr ? "Réserver" : "Book"}{price ? ` · ${money(total(price.cents))}` : ""}</Text>}
              </TouchableOpacity>
              <Text style={s.fine}>{fr ? "Vous recevez un code de dépôt. Le paiement se fait au stationnement." : "You get a drop-off code. Payment is made at the lot."}</Text>
            </>
          )}

          {stage === "code" && done && (
            <>
              <Text style={s.lead}>{fr ? "Apportez le colis au stationnement et montrez ce code." : "Bring the parcel to the lot and show this code."}</Text>
              <View style={s.code}>
                <Text style={s.codeK}>{fr ? "CODE DE DÉPÔT" : "DROP-OFF CODE"}</Text>
                <Text style={s.codeV}>{done.code}</Text>
                <Text style={s.priceS}>{from?.name}</Text>
              </View>
              <View style={s.sum}>
                <Row art={<LotArt size={30} />} k={fr ? "DÉPÔT" : "DROP IT AT"} v={from?.name ?? ""} sub={from?.address ?? undefined} />
                <Row art={<PersonArt size={30} />} k={fr ? "LIVRÉ À" : "DELIVER TO"} v={`${rName.trim()} · ${rPhone.trim()}`} sub={toKind === "lot" ? (toLot?.name ?? "") : toAddr} />
                <Row art={<ParcelArt size={30} />} k={fr ? "COLIS" : "PARCEL"} v={`${sizeLabel(size)} · ${money(total(done.price_cents))}`} sub={`${fr ? "Payé par" : "Paid by"} : ${payerLabel(payer).toLowerCase()} · ${method === "interac" ? "Interac" : (fr ? "comptant" : "cash")}${note.trim() ? ` · ${note.trim()}` : ""}`} last />
              </View>
              <TouchableOpacity style={s.ghost} onPress={openMaps} activeOpacity={0.85}><Navigation size={16} color={Colors.t1} /><Text style={s.ghostT}>{fr ? "Itinéraire vers le stationnement" : "Directions to the lot"}</Text></TouchableOpacity>
              <TouchableOpacity style={s.cta} onPress={() => router.replace("/(passenger)/my-trip" as any)} activeOpacity={0.85}>
                <Check size={17} color="#fff" /><Text style={s.ctaT}>  {fr ? "Terminé" : "Done"}</Text>
              </TouchableOpacity>
              <Text style={s.fine}>{fr ? "Le code est aussi dans « Mon voyage »." : "The code is also in « My trip »."}</Text>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Row({ art, k, v, sub, last }: { art: React.ReactNode; k: string; v: string; sub?: string; last?: boolean }) {
  return (
    <View style={[s.row, last && { borderBottomWidth: 0 }]}>
      {art}
      <View style={{ flex: 1 }}>
        <Text style={s.rowK}>{k}</Text>
        <Text style={s.rowV}>{v}</Text>
        {!!sub && <Text style={s.priceS}>{sub}</Text>}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
  title: { color: Colors.t1, fontSize: 18, fontWeight: "900" },
  hero: { height: 96, borderRadius: 16, backgroundColor: "#FDEBD6", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  lead: { color: Colors.t2, fontSize: 13, marginTop: 10, lineHeight: 18 },
  label: { color: Colors.t2, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 18, marginBottom: 8 },
  chip: { borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.t1, borderColor: Colors.t1 },
  chipT: { color: Colors.t1, fontWeight: "800", fontSize: 12.5 },
  chipTOn: { color: Colors.bg },
  seg: { flexDirection: "row", backgroundColor: Colors.surface, borderRadius: 12, padding: 3, marginBottom: 8 },
  segI: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: "center" },
  segOn: { backgroundColor: Colors.card, shadowColor: "#000", shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segT: { color: Colors.t2, fontWeight: "800", fontSize: 12.5 },
  segTOn: { color: Colors.t1 },
  ok: { color: Colors.green, fontSize: 12, fontWeight: "800", marginTop: 8 },
  change: { color: ORANGE, fontWeight: "800" },
  input: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, paddingHorizontal: 13, paddingVertical: Platform.OS === "ios" ? 13 : 10, color: Colors.t1, fontSize: 15 },
  size: { flex: 1, alignItems: "center", borderWidth: 2, borderColor: Colors.border, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 4, backgroundColor: Colors.card },
  sizeOn: { borderColor: Colors.t1 },
  sizeT: { color: Colors.t1, fontWeight: "900", fontSize: 13, marginTop: 4 },
  sizeS: { color: Colors.t3, fontSize: 10.5, textAlign: "center", marginTop: 1, lineHeight: 13 },
  bd: { marginTop: 8, paddingHorizontal: 13 },
  bdRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 3 },
  bdK: { color: Colors.t3, fontSize: 13, fontWeight: "700" },
  bdV: { color: Colors.t1, fontSize: 14, fontWeight: "900" },
  priceBox: { flexDirection: "row", alignItems: "center", marginTop: 18, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 13 },
  priceK: { color: Colors.t1, fontWeight: "900", fontSize: 14 },
  priceS: { color: Colors.t3, fontSize: 11.5, marginTop: 2 },
  priceV: { color: Colors.t1, fontWeight: "900", fontSize: 18 },
  cta: { flexDirection: "row", justifyContent: "center", alignItems: "center", backgroundColor: ORANGE, borderRadius: 13, paddingVertical: 15, marginTop: 20 },
  ctaT: { color: "#fff", fontWeight: "900", fontSize: 15.5 },
  fine: { color: Colors.t3, fontSize: 11, textAlign: "center", marginTop: 10, lineHeight: 16 },
  code: { marginTop: 12, borderWidth: 2, borderStyle: "dashed", borderColor: ORANGE, borderRadius: 16, backgroundColor: "#FFF8F0", alignItems: "center", paddingVertical: 16 },
  codeK: { color: "#B85A00", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  codeV: { color: "#15171C", fontSize: 38, fontWeight: "900", letterSpacing: 5, marginVertical: 2 },
  sum: { marginTop: 12, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14 },
  row: { flexDirection: "row", gap: 10, padding: 12, borderBottomWidth: 1, borderBottomColor: Colors.border, alignItems: "flex-start" },
  rowK: { color: Colors.t3, fontSize: 10, fontWeight: "900", letterSpacing: 0.6 },
  rowV: { color: Colors.t1, fontWeight: "800", fontSize: 13.5, marginTop: 1 },
  ghost: { flexDirection: "row", gap: 8, justifyContent: "center", alignItems: "center", borderWidth: 1.5, borderColor: Colors.t1, borderRadius: 13, paddingVertical: 12, marginTop: 14 },
  ghostT: { color: Colors.t1, fontWeight: "800", fontSize: 14 },
});
