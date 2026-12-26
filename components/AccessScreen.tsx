// Mon accès / My access — mockup C (Thomas, 2026-12-26): status first, one big card-payment button, then Interac and
// cash. Used by Profile → Mon accès and, when access has lapsed, by the start-up gate ((auth)/subscribe).
import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, AppState, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import { ArrowLeft, CreditCard, Banknote, Landmark, Copy } from "lucide-react-native";
import { Colors } from "../constants/colors";
import { useStrings } from "../hooks/useStrings";
import { MembershipAPI, type Membership } from "../services/membership";

const money = (c: number, fr: boolean) => fr ? (c / 100).toFixed(2).replace(".", ",") + " $" : "$" + (c / 100).toFixed(2);
const day = (d: string | null | undefined, fr: boolean) =>
  d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString(fr ? "fr-CA" : "en-CA", { day: "numeric", month: "long", year: "numeric" }) : "—";

export default function AccessScreen({ onBack, onAccess }: { onBack?: () => void; onAccess?: () => void }) {
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [m, setM] = useState<Membership | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<"interac" | "cash" | null>(null);
  const waiting = useRef(false);

  const load = useCallback(async () => {
    const x = await MembershipAPI.mine();
    setM(x); setLoading(false);
    if (x && onAccess && (x.ok || x.is_lead) && x.state !== "suspended") onAccess();
    return x;
  }, [onAccess]);
  useEffect(() => { load(); }, [load]);

  // Back from the browser: ask Stripe now, then refresh.
  useEffect(() => {
    const sub = AppState.addEventListener("change", async (st) => {
      if (st !== "active") return;
      if (waiting.current) {
        waiting.current = false; setBusy(true);
        const n = await MembershipAPI.checkCard().catch(() => 0);
        await load(); setBusy(false);
        if (n > 0) Alert.alert(fr ? "Paiement reçu" : "Payment received", fr ? "Votre mois est ajouté." : "Your month has been added.");
      } else load();
    });
    return () => sub.remove();
  }, [load, fr]);

  const payCard = async () => {
    setBusy(true);
    const r = await MembershipAPI.openCard();
    setBusy(false);
    if (r.ok) { waiting.current = true; return; }
    if (r.error === "already_paid") { load(); return; }
    Alert.alert(fr ? "Lien indisponible" : "Link unavailable", fr ? "Réessayez dans un instant, ou payez par Interac." : "Try again in a moment, or pay by Interac.");
  };

  const copy = async (txt: string) => {
    await Clipboard.setStringAsync(txt);
    Alert.alert(fr ? "Copié" : "Copied", txt);
  };

  if (loading) return <SafeAreaView style={s.container}><ActivityIndicator color={Colors.accent} style={{ marginTop: 80 }} /></SafeAreaView>;
  if (!m) return (
    <SafeAreaView style={s.container}>
      <Text style={[s.body, { margin: 24 }]}>{fr ? "Impossible de charger votre accès. Vérifiez votre connexion." : "Couldn't load your access. Check your connection."}</Text>
      <TouchableOpacity onPress={load} style={[s.btn, { margin: 24 }]}><Text style={s.btnText}>{fr ? "Réessayer" : "Retry"}</Text></TouchableOpacity>
    </SafeAreaView>
  );

  const total = money(m.total_cents, fr);
  const preStart = new Date().toISOString().slice(0, 10) < m.starts_on;
  // the status card
  const card = (() => {
    if (m.state === "waived") return { tone: "ok", kicker: fr ? "EXEMPTÉ" : "EXEMPT", title: fr ? "Aucun paiement requis" : "No payment required", sub: "" };
    if (m.free_until) return { tone: "ok", kicker: fr ? "MOIS GRATUIT" : "FREE MONTH", title: (fr ? "Gratuit jusqu'au " : "Free until ") + day(m.free_until, fr), sub: "" };
    if (m.state === "suspended") return { tone: "bad", kicker: fr ? "ACCÈS SUSPENDU" : "ACCESS SUSPENDED",
      title: fr ? "Vous ne pouvez plus rejoindre une file" : "You can't join a line",
      sub: fr ? `Payez ${total} : vous êtes réactivé dès que le paiement est reçu.` : `Pay ${total}: you're reinstated as soon as the payment arrives.` };
    if (m.state === "grace") return { tone: "warn", kicker: fr ? "PAIEMENT EN RETARD" : "PAYMENT OVERDUE",
      title: (fr ? "Suspendu le " : "Suspended on ") + day(m.suspends_on, fr),
      sub: fr ? `Votre mois s'est terminé le ${day(m.paid_until, fr)}.` : `Your month ended on ${day(m.paid_until, fr)}.` };
    if (preStart) return { tone: "warn", kicker: fr ? "NOUVEAU · DÈS LE 1ER JANVIER" : "NEW · FROM JANUARY 1",
      title: fr ? `L'accès coûte ${total} par mois` : `Access is ${total} a month`,
      sub: fr ? `100 $ + taxes. Payez avant le ${day(m.suspends_on, fr)} pour ne pas être suspendu. Payer maintenant couvre janvier.`
              : `$100 + tax. Pay before ${day(m.suspends_on, fr)} to avoid suspension. Paying now covers January.` };
    if (m.state === "due_soon") return { tone: "warn", kicker: fr ? "À RENOUVELER" : "RENEW SOON",
      title: fr ? `Votre accès se termine dans ${m.days_left} jour${m.days_left > 1 ? "s" : ""}` : `Your access ends in ${m.days_left} day${m.days_left > 1 ? "s" : ""}`,
      sub: (fr ? "Le " : "On ") + day(m.paid_until, fr) + "." };
    return { tone: "ok", kicker: fr ? "ACCÈS ACTIF" : "ACCESS ACTIVE", title: (fr ? "Payé jusqu'au " : "Paid until ") + day(m.paid_until, fr),
      sub: fr ? "Un nouveau paiement s'ajoute à la fin de ce mois." : "A new payment adds a month after this one." };
  })();
  const tone = card.tone === "bad" ? { bg: "rgba(239,68,68,.12)", bd: Colors.red, k: Colors.red }
    : card.tone === "warn" ? { bg: "rgba(255,107,0,.12)", bd: Colors.accentWarm, k: Colors.accentWarmText }
    : { bg: Colors.card, bd: Colors.border, k: Colors.green };
  const showPay = m.state !== "waived" && !m.is_lead;

  return (
    <SafeAreaView style={s.container} edges={["top", "bottom"]}>
      <View style={s.header}>
        {onBack ? (
          <TouchableOpacity onPress={onBack} style={s.back} accessibilityLabel={fr ? "Retour" : "Back"}>
            <ArrowLeft size={22} color={Colors.t1} strokeWidth={2.2} />
          </TouchableOpacity>) : <View style={{ width: 8 }} />}
        <Text style={s.h1}>{fr ? "Mon accès" : "My access"}</Text>
        {busy && <ActivityIndicator color={Colors.accent} />}
      </View>

      <ScrollView contentContainerStyle={s.inner} indicatorStyle={Colors.bg === "#15171C" ? "white" : "black"} persistentScrollbar
        refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={Colors.t2} />}>
        <View style={[s.status, { backgroundColor: tone.bg, borderColor: tone.bd }]}>
          <Text style={[s.kicker, { color: tone.k }]}>{card.kicker}</Text>
          <Text style={s.statusTitle}>{card.title}</Text>
          {!!card.sub && <Text style={s.statusSub}>{card.sub}</Text>}
        </View>

        {showPay && <>
          <TouchableOpacity onPress={payCard} disabled={busy} activeOpacity={0.85} style={[s.big, busy && { opacity: 0.6 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <CreditCard size={20} color={Colors.accentText} strokeWidth={2.2} />
              <Text style={s.bigText}>{fr ? `Payer ${total} maintenant` : `Pay ${total} now`}</Text>
            </View>
            <Text style={s.bigSub}>{fr ? "Par carte · page de paiement sécurisée" : "By card · secure payment page"}</Text>
          </TouchableOpacity>

          <Text style={s.section}>{fr ? "AUTRES FAÇONS DE PAYER" : "OTHER WAYS TO PAY"}</Text>
          <View style={s.tiles}>
            <TouchableOpacity onPress={() => setOpen(open === "interac" ? null : "interac")} activeOpacity={0.85} style={[s.tile, open === "interac" && s.tileOn]}>
              <Landmark size={20} color={Colors.t1} strokeWidth={2} />
              <Text style={s.tileTitle}>Interac</Text>
              <Text style={s.tileSub}>{fr ? "Virement avec votre référence" : "e-Transfer with your reference"}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setOpen(open === "cash" ? null : "cash")} activeOpacity={0.85} style={[s.tile, open === "cash" && s.tileOn]}>
              <Banknote size={20} color={Colors.t1} strokeWidth={2} />
              <Text style={s.tileTitle}>{fr ? "Comptant" : "Cash"}</Text>
              <Text style={s.tileSub}>{fr ? "À un écrivain désigné" : "To a designated writer"}</Text>
            </TouchableOpacity>
          </View>

          {open === "interac" && (
            <View style={s.panel}>
              <Row label={fr ? "Envoyer à" : "Send to"} value={m.interac_to ?? (fr ? "Demandez au point de départ" : "Ask at the lot")} onCopy={m.interac_to ? () => copy(m.interac_to!) : undefined} />
              {!!m.interac_name && <Row label={fr ? "Au nom de" : "Name"} value={m.interac_name} />}
              <Row label={fr ? "Montant" : "Amount"} value={total} />
              <Row label={fr ? "Message" : "Message"} value={m.reference} strong onCopy={() => copy(m.reference)} />
              <Text style={s.note}>{fr ? "Écrivez votre référence dans le message du virement : votre mois s'ajoute automatiquement."
                : "Put your reference in the transfer message: your month is added automatically."}</Text>
            </View>)}
          {open === "cash" && (
            <View style={s.panel}>
              <Text style={s.body}>{fr ? `Remettez ${total} à un écrivain désigné au point de départ. Il l'inscrit sur la tablette et vous recevez un reçu ici.`
                : `Hand ${total} to a designated writer at the lot. They record it on the tablet and you get a receipt here.`}</Text>
              <Text style={s.code}>{m.reference}</Text>
              <Text style={s.note}>{fr ? "Montrez ce code pour qu'il vous trouve rapidement." : "Show this code so they can find you quickly."}</Text>
            </View>)}
        </>}

        <View style={s.priceRow}>
          <Text style={s.priceLabel}>{fr ? "Accès chauffeur" : "Driver access"}</Text>
          <Text style={s.priceVal}>{money(m.fee_cents, fr)} + {fr ? "taxes" : "tax"} = {total} / {fr ? "mois" : "month"}</Text>
        </View>

        {m.payments.length > 0 && <>
          <Text style={s.section}>{fr ? "DERNIERS PAIEMENTS" : "RECENT PAYMENTS"}</Text>
          <View style={s.list}>
            {m.payments.map((p, i) => (
              <View key={i} style={[s.payRow, i > 0 && { borderTopWidth: 1, borderTopColor: Colors.border }]}>
                <Text style={s.body}>{day(p.paid_at, fr)} · {p.method === "cash" ? (fr ? "Comptant" : "Cash") : p.method === "card" ? (fr ? "Carte" : "Card") : "Interac"}</Text>
                <Text style={[s.body, { fontWeight: "800" }]}>{money(p.amount_cents, fr)}</Text>
              </View>))}
          </View>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ label, value, strong, onCopy }: { label: string; value: string; strong?: boolean; onCopy?: () => void }) {
  return (
    <View style={s.kv}>
      <Text style={s.kvLabel}>{label}</Text>
      <Text style={[s.kvVal, strong && { color: Colors.accentWarmText }]} selectable>{value}</Text>
      {onCopy && <TouchableOpacity onPress={onCopy} style={s.copy} accessibilityLabel="Copier / Copy"><Copy size={18} color={Colors.t2} /></TouchableOpacity>}
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  h1: { flex: 1, fontSize: 20, fontWeight: "800", color: Colors.t1 },
  inner: { padding: 16, paddingTop: 4, gap: 12, paddingBottom: 40 },
  status: { borderWidth: 1.5, borderRadius: 16, padding: 18, gap: 6 },
  kicker: { fontSize: 12, fontWeight: "800", letterSpacing: 0.8 },
  statusTitle: { fontSize: 24, fontWeight: "800", color: Colors.t1, lineHeight: 30 },
  statusSub: { fontSize: 14, color: Colors.t2, lineHeight: 20 },
  big: { minHeight: 64, borderRadius: 14, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center", paddingVertical: 10, gap: 2 },
  bigText: { fontSize: 18, fontWeight: "800", color: Colors.accentText },
  bigSub: { fontSize: 12.5, fontWeight: "600", color: Colors.accentText, opacity: 0.85 },
  section: { fontSize: 12, fontWeight: "800", letterSpacing: 0.8, color: Colors.t2, marginTop: 6 },
  tiles: { flexDirection: "row", gap: 10 },
  tile: { flex: 1, minHeight: 104, borderRadius: 14, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, padding: 14, gap: 4 },
  tileOn: { borderColor: Colors.accent, borderWidth: 1.5 },
  tileTitle: { fontSize: 16, fontWeight: "800", color: Colors.t1, marginTop: 4 },
  tileSub: { fontSize: 12.5, color: Colors.t2, lineHeight: 17 },
  panel: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, gap: 10 },
  kv: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 },
  kvLabel: { width: 84, fontSize: 13.5, color: Colors.t2 },
  kvVal: { flex: 1, fontSize: 15, fontWeight: "700", color: Colors.t1 },
  copy: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  note: { fontSize: 13, color: Colors.t2, lineHeight: 18 },
  body: { fontSize: 14.5, color: Colors.t1, lineHeight: 20 },
  code: { alignSelf: "stretch", textAlign: "center", backgroundColor: "#FFFFFF", color: "#1B2130", borderRadius: 12, paddingVertical: 16, fontSize: 30, fontWeight: "800", letterSpacing: 3, overflow: "hidden" },
  priceRow: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4 },
  priceLabel: { fontSize: 13.5, color: Colors.t2 },
  priceVal: { fontSize: 13.5, fontWeight: "800", color: Colors.t1, flexShrink: 1, textAlign: "right" },
  list: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14 },
  payRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 12 },
  btn: { minHeight: 48, borderRadius: 12, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center" },
  btnText: { color: Colors.accentText, fontWeight: "800", fontSize: 15 },
});

// Profile card: the access state at a glance, tap → Mon accès.
export function AccessCard({ onPress }: { onPress: () => void }) {
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [m, setM] = useState<Membership | null>(null);
  useEffect(() => { MembershipAPI.mine().then(setM); }, []);
  const label = !m ? "…" : m.state === "suspended" ? (fr ? "Suspendu" : "Suspended")
    : m.state === "grace" ? (fr ? "En retard" : "Overdue") : m.state === "due_soon" ? (fr ? "À renouveler" : "Renew soon")
    : m.state === "waived" ? (fr ? "Exempté" : "Exempt") : (fr ? "Actif" : "Active");
  // Hidden until Thomas says to display it (server switch access_card_visible), and while loading.
  if (!m || !m.show_card) return null;
  const col = !m ? Colors.t3 : m.state === "suspended" ? Colors.red : m.state === "grace" || m.state === "due_soon" ? Colors.accentWarm : Colors.green;
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.85} style={c.card}>
      <View style={c.row}>
        <Text style={c.title}>{fr ? "Mon accès" : "My access"}</Text>
        <View style={[c.badge, { backgroundColor: col + "20", borderColor: col + "40" }]}><Text style={[c.badgeText, { color: col }]}>{label}</Text></View>
      </View>
      {m && <Text style={c.sub}>{m.state === "waived" ? (fr ? "Aucun paiement requis" : "No payment required")
        : (fr ? "Payé jusqu'au " : "Paid until ") + day(m.paid_until, fr) + " · " + money(m.total_cents, fr) + (fr ? " / mois" : " / month")}</Text>}
      <Text style={c.link}>{fr ? "Payer ou voir les détails →" : "Pay or see details →"}</Text>
    </TouchableOpacity>
  );
}
const c = StyleSheet.create({
  card: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 16, marginBottom: 12, gap: 4 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 15, fontWeight: "800", color: Colors.t1 },
  badge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: "800" },
  sub: { fontSize: 13.5, color: Colors.t2 },
  link: { fontSize: 13.5, fontWeight: "700", color: Colors.accent, marginTop: 4 },
});
