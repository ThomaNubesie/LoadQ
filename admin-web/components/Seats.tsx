"use client";
import { CustomerCard } from "@/components/CustomerCard";
import { Wordmark } from "@/components/Brand";
// LoadQ — seats and money, on the sheet.
//
// A car may leave with an unpaid passenger only once that passenger's payment method is chosen
// (Interac or Comptant) — the driver collects on the way (Thomas, 2026-12-06). That rule lives in
// the database (loadq_list_depart refuses with `unmarked_seats`), so this file cannot weaken it.
// Who still owes after departure is on the sheet's « Départs » list and in the driver's app.
//
// Two facts drive the whole design:
//   · the $5 comes OUT of the $30, so a seat pays the driver $25 and never $35;
//   · the money is LoadQ's, never the driver's — every seat settles to our Interac or
//     Stripe, and the driver is paid afterwards out of the frozen record.
// Neither is obvious to someone holding a tablet at Universal Grocery, so both are on screen.
import { ask, askPrompt } from "@/components/Ask";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { X, CreditCard, Smartphone, UserRound, Check, Trash2, Copy, Banknote, MessageSquare, Pencil } from "lucide-react";
import SeatGlyph from "./SeatGlyph";
import { BRAND_AZURE as AZURE } from "./Brand";
import { cleanEmail, isValidEmail, BAD_EMAIL } from "../lib/email";

export type Seat = {
  id: string; seat_no: number; name: string | null; phone: string | null;
  channel: "app" | "point"; method: "card" | "interac" | "cash" | "credit" | null;
  status: "awaiting" | "paid"; fare_cents: number; reference: string; paid_at: string | null;
  // 2026-12-01: a package takes a seat at the seat price; name/phone = the sender.
  kind?: "passenger" | "parcel"; email?: string | null; recipient_name?: string | null; recipient_phone?: string | null;
  parcel_eta?: string | null;   // estimated delivery, set at departure (2026-12-17)
  pay_intent?: "interac" | "cash" | null; to_driver?: boolean; fee_cents?: number;
  parcel_dropoff?: string | null; parcel_dropoff_lot_address?: string | null; parcel_address?: string | null; parcel_payer?: "sender" | "recipient" | "split" | null;
};
export type CarSeats = { entry_id: string; capacity: number; fare_cents: number; seats: Seat[] };
type Pal = { ink: string; ink2: string; faint: string; line: string; rule: string;
  ruleSoft: string; sheet: string; strip: string; green: string; red: string; amber: string };

// Package colour (parcel-slip brown), same in both sheet themes.
const PARCEL = "#8A5A14";

// Release reasons, in the order of loadq_seat_release_reason.sort (MacBook, 2026-12-07).
const RELEASE_REASONS: [string, string, string][] = [
  ["long_wait", "Pour ne pas la faire attendre", "So they would not keep waiting"],
  ["no_show", "Client absent au départ", "Passenger not there at departure"],
  ["car_left", "La voiture est partie", "The car departed"],
  ["moved_car", "Place déplacée (autre voiture)", "Moved to another car"],
  ["client_ask", "À la demande du client", "At the passenger's request"],
  ["unpaid", "Non payée", "Not paid"],
  ["duplicate", "Réservation en double", "Duplicate booking"],
  ["error", "Erreur de saisie", "Entered in error"],
];

export const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";

// Has the webhook flipped this seat yet? Asked on every refresh while a link is open.
const seatsPaid = (car: CarSeats | null, seatId: string) =>
  !!car?.seats.find((s) => s.id === seatId && s.status === "paid");

// ── the strip that sits under a driver's name on the sheet ────────────────────────────────
// One dot per seat the car actually has. Filled-and-paid is solid, filled-and-owing is
// hollow amber, empty is a faint outline. At a glance: how full, and who still owes.
export function SeatStrip({ car, C, onOpen }: { car: CarSeats | undefined; C: Pal; onOpen: () => void }) {
  if (!car || car.capacity < 1) return null;
  const byNo = new Map(car.seats.map((s) => [s.seat_no, s]));
  const owing = car.seats.filter((s) => s.status !== "paid").length;
  const paid = car.seats.filter((s) => s.status === "paid");
  const takings = paid.reduce((n, s) => n + s.fare_cents, 0);

  return (
    <div onClick={onOpen} style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 5, cursor: "pointer" }}>
      {Array.from({ length: car.capacity }, (_, i) => {
        const s = byNo.get(i + 1);
        return (
          <SeatGlyph key={i} w={15}
            state={!s ? "free" : s.status === "paid" ? "paid" : "owing"}
            color={{ paid: C.green, owing: C.amber, free: C.line }}
            title={s ? `${s.name ?? "Place " + (i + 1)} — ${s.status === "paid" ? "payé" : "à encaisser"}`
                     : `Place ${i + 1} libre`} />
        );
      })}
      <span style={{ fontSize: 12, color: owing ? C.amber : C.faint, fontWeight: owing ? 700 : 500, marginLeft: 2 }}>
        {owing ? `${owing} à encaisser` : paid.length ? `${money(takings)} encaissés` : "places libres"}
      </span>
    </div>
  );
}

// ── the panel: fill seats, take the money, then let the car go ────────────────────────────
export function SeatPanel({ entryId, driver, driverId, C, onClose, onChanged, onDeparted, limited, departed }: {
  entryId: string; driver: string; driverId?: string; C: Pal; limited?: boolean;
  // opened from « Départs » for a car already gone (2026-12-13): add / remove / pay, no « Partir »
  departed?: boolean;
  onClose: () => void; onChanged: () => void;
  onDeparted: (receipt: any) => void;
}) {
  const [car, setCar] = useState<CarSeats | null>(null);
  // The driver's phone and email, shown under their name (2026-11-29) — same writer-gated profile read.
  const [contact, setContact] = useState<{ phone: string | null; email: string | null } | null>(null);
  useEffect(() => {
    if (!driverId) return;
    supabase.rpc("loadq_sheet_driver_get", { p_driver: driverId })
      .then(({ data }) => { if (data?.ok) setContact({ phone: data.driver.phone, email: data.driver.email }); });
  }, [driverId]);
  const [fee, setFee] = useState(500);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [name, setName] = useState(""); const [phone, setPhone] = useState("");
  // How many seats this customer takes (2026-11-29): one name + phone, N seats, one reference.
  const [count, setCount] = useState(1);
  // Passager / Colis switch (option A, 2026-12-01) + the passenger's email + the package's recipient.
  const [kind, setKind] = useState<"passenger" | "parcel">("passenger");
  const [email, setEmail] = useState("");
  const [rName, setRName] = useState(""); const [rPhone, setRPhone] = useState("");
  const [rEmail, setREmail] = useState("");   // parcel: recipient's email (2026-12-17); the sender's goes in « email »
  // Parcel drop-off and payer (2026-12-10): a lot in the destination city, a precise address if asked, who pays.
  const [lots, setLots] = useState<{ id: string; name: string; address: string | null }[]>([]);
  const [dropLot, setDropLot] = useState(""); const [dropAddr, setDropAddr] = useState("");
  const [payer, setPayer] = useState<"sender" | "recipient" | "split" | null>(null);
  useEffect(() => { supabase.rpc("loadq_parcel_dropoff_lots", { p_entry: entryId }).then(({ data }) => setLots(Array.isArray(data) ? data : [])); }, [entryId]);
  // origin tax rate of this car's lot (2026-12-24) — for the « + taxes = … » hint next to the price field
  const [taxRate, setTaxRate] = useState(0);
  useEffect(() => {
    supabase.rpc("loadq_seat_disclosure", { p_entry: entryId }).then(({ data }) => {
      setTaxRate(data?.ok && data.rate_cents ? (data.tax_cents ?? 0) / data.rate_cents : 0);
    });
  }, [entryId]);
  // How the customer pays, chosen at registration (2026-12-05): only Interac sends the instructions.
  // PTC licence (2026-12-20): no cash for new seats — Interac only, pre-selected. Legacy cash seats still close below.
  const [payIntent, setPayIntent] = useState<"interac" | "cash" | null>("interac");
  // 2026-12-11 (Thomas): change the price when registering — principal admin / admins. Empty = the car's price.
  const [price, setPrice] = useState("");
  const [canPrice, setCanPrice] = useState(false);
  // Parcel booked in the client app (2026-12-20): the writer types the client's drop-off code and the form fills in.
  // The price is the one the client was shown in the app (lot 30/50/75 $, address = Kolis); it is put on the seat
  // server-side by loadq_parcel_booking_attach, so writers who cannot change prices still get it right.
  const [appCode, setAppCode] = useState("");
  const [appBooking, setAppBooking] = useState<{ code: string; price_cents: number; to_label: string; size: string; note: string | null } | null>(null);
  const loadAppCode = async () => {
    if (!appCode.trim()) return;
    const { data } = await supabase.rpc("loadq_parcel_booking_get", { p_code: appCode.trim() });
    if (!data?.ok) { setAppBooking(null); return say(data?.error === "not_found" ? "Code introuvable (ou déjà déposé / annulé) · Code not found." : "Code : accès refusé · Code: not allowed.", true); }
    setKind("parcel");
    setName(data.sender_name ?? ""); setPhone(data.sender_phone ?? ""); setEmail(data.sender_email ?? "");
    setRName(data.recipient_name ?? ""); setRPhone(data.recipient_phone ?? ""); setREmail(data.recipient_email ?? "");
    setPayer(data.payer ?? null); setPayIntent("interac"); setPrice("");
    if (data.to_zone_id) {
      if (lots.some((l) => l.id === data.to_zone_id)) { setDropLot(data.to_zone_id); setDropAddr(""); }
      else { setDropLot(""); setDropAddr(""); say(`Ce colis va à ${data.to_label} — ce n'est pas la destination de cette voiture · This parcel goes to ${data.to_label}.`, true); }
    } else { setDropLot(""); setDropAddr(data.to_address ?? ""); }
    setAppBooking({ code: data.code, price_cents: data.price_cents, to_label: data.to_label ?? "", size: data.size, note: data.note ?? null });
  };
  useEffect(() => {
    Promise.all([supabase.rpc("loadq_sheet_is_lead"), supabase.rpc("loadq_is_admin")])
      .then(([a, b]) => setCanPrice(a.data === true || b.data === true));
  }, []);
  // Known clients fill in as you type (2026-12-08): name or phone → loadq_customer_search.
  const [sugg, setSugg] = useState<{ id: string; name: string; phone: string | null; email: string | null; trips: number }[]>([]);
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (adding === null || kind !== "passenger" || picked) { setSugg([]); return; }
    const d = phone.replace(/\D/g, "");
    const q = d.length >= 3 ? d : name.trim();
    if (q.length < 2) { setSugg([]); return; }
    const tm = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_customer_search", { p_q: q, p_limit: 5 });
      setSugg(Array.isArray(data) ? data : []);
    }, 200);
    return () => clearTimeout(tm);
  }, [name, phone, kind, adding, picked]);
  const pick = (c: { name: string; phone: string | null; email: string | null }) => {
    setName(c.name); if (c.phone) setPhone(c.phone); if (c.email) setEmail(c.email); setSugg([]); setPicked(true);
  };
  // Customer card + move to another driver (2026-12-03).
  const [custFor, setCustFor] = useState<string | null>(null);
  const resetForm = () => { setDropLot(""); setDropAddr(""); setPayer(null); setPicked(false); setSugg([]); setAdding(null); setName(""); setPhone(""); setCount(1); setKind("passenger"); setEmail(""); setRName(""); setRPhone(""); setREmail(""); setPayIntent("interac"); setPrice(""); setAppCode(""); setAppBooking(null); };
  // A live Stripe payment link for one seat. Held open until the webhook flips the seat,
  // which is why the panel polls while it is showing.
  const [pay, setPay] = useState<{ seat: string; url: string; reference: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // A seat awaiting the passenger's yes/no, with what they are being shown.
  const [pending, setPending] = useState<{ seat_no: number; name: string; phone: string; count: number; disclosure: any;
    kind: "passenger" | "parcel"; email: string; rName: string; rPhone: string; rEmail?: string; intent: "interac" | "cash";
    dropLot?: string; dropAddr?: string; payer?: "sender" | "recipient" | "split" | null; appCode?: string } | null>(null);

  const load = async () => {
    const { data } = await supabase.rpc("loadq_seats_for_entry", { p_entry: entryId });
    if (data?.ok) {
      setCar({ entry_id: entryId, capacity: data.capacity, fare_cents: data.fare_cents, seats: data.seats ?? [] });
      setFee(data.fee_cents ?? 500);
    } else setMsg({ t: data?.error ?? "erreur", bad: true });
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [entryId]);

  const say = (t: string, bad?: boolean) => { setMsg({ t, bad }); setTimeout(() => setMsg(null), 4000); };
  const run = async (fn: () => PromiseLike<any>) => {
    setBusy(true); const d = await fn(); setBusy(false);
    await load(); onChanged();
    return d;
  };

  // Ottawa's PTC guide requires the passenger to be shown the driver, the vehicle, the rate and
  // the surcharge BEFORE the trip is agreed, and requires a record of their acceptance or
  // refusal. So selling a seat is two steps now: disclose, then record the answer.
  const openSeat = async (n: number) => {
    if (kind === "parcel") {
      if (!name.trim()) return say("Le nom de l'expéditeur · Sender's name.", true);
      if (!rName.trim()) return say("Le nom du destinataire · Recipient's name.", true);
      if (!dropLot && !dropAddr.trim()) return say("Où déposer le colis : un lot LoadQ ou une adresse · Drop-off: a LoadQ lot or an address.", true);
      if (!payer) return say("Qui paie : expéditeur, destinataire ou partagé · Who pays: sender, recipient or split.", true);
    } else if (!name.trim()) return say("Le nom du passager, au moins un prénom · Passenger's name, at least a first name.", true);
    // Phone and email are required (2026-12-05, Thomas: "email and phone number should not be facultatif").
    if (phone.replace(/\D/g, "").length < 10) return say(kind === "parcel" ? "Le téléphone de l'expéditeur (10 chiffres) · Sender's phone (10 digits)." : "Le téléphone du passager (10 chiffres) · Passenger's phone (10 digits).", true);
    if (kind === "passenger" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return say("Le courriel du passager (ex. nom@exemple.com) · Passenger's email (e.g. name@example.com).", true);
    if (!payIntent) return say("Choisissez le paiement : Interac · Choose payment: Interac.", true);
    if (kind === "passenger" && email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return say("Courriel invalide · Invalid email.", true);
    // parcel emails are optional, but must be well-formed when given (2026-12-17)
    if (kind === "parcel" && [email, rEmail].some((x) => x.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.trim()))) return say("Courriel invalide · Invalid email.", true);
    const { data: disc } = await supabase.rpc("loadq_seat_disclosure", { p_entry: entryId });
    if (!disc?.ok) return say(errText(disc?.error), true);
    // 13 % HST on the rate (2026-12-24): the server returns the HST for the route fare; a typed or app price gets
    // the same rate. The server adds the same HST when the seat is recorded (loadq__seat_tax_cents).
    // origin rate (2026-12-24): Ontario 13 %, Québec 14,975 %, Moncton 15 % — from the server's disclosure
    const taxPct = disc.rate_cents ? (disc.tax_cents ?? 0) / disc.rate_cents : 0.13;
    const hst = (c: number) => Math.round(c * taxPct);
    // A changed price is what the client sees and accepts (by-law: the rate before the trip).
    if (canPrice && price.trim()) {
      const c = Math.round(parseFloat(price.replace(",", ".")) * 100);
      if (!Number.isFinite(c) || c < 0 || c > 100000) return say("Prix invalide · Invalid price.", true);
      if (c !== disc.rate_cents) { disc.rate_cents = c; disc.tax_cents = hst(c); disc.estimate_cents = c + hst(c) + (disc.surcharge_cents ?? 0); disc.custom_price = true; }
    }
    // 2027-01-02: clean pasted email links, refuse addresses that cannot receive mail
    const em = cleanEmail(email), rem = kind === "parcel" ? cleanEmail(rEmail) : "";
    if ((em && !isValidEmail(em)) || (rem && !isValidEmail(rem))) return say(BAD_EMAIL, true);
    // A parcel booked in the app: the client accepts the price they were shown there.
    const app = kind === "parcel" && appBooking ? appBooking : null;
    if (app) { disc.rate_cents = app.price_cents; disc.tax_cents = hst(app.price_cents); disc.estimate_cents = app.price_cents + hst(app.price_cents) + (disc.surcharge_cents ?? 0); disc.custom_price = false; disc.app_booking = app.code; }
    // 2026-12-24 (Thomas: "add surcharge to parcels"): parcels pay rate + HST + accessibility surcharge, like passengers.
    setPending({ seat_no: n, name: name.trim(), phone: phone.trim(), count, disclosure: disc,
      kind, email: em, rName: rName.trim(), rPhone: rPhone.trim(), rEmail: rem, intent: payIntent,
      dropLot, dropAddr: dropAddr.trim(), payer, appCode: app?.code });
  };

  // The passenger said yes: create the seat, then stamp the acceptance with what was on screen.
  const confirmSeat = async (accepted: boolean) => {
    const p = pending; if (!p) return;
    if (!accepted) { setPending(null); resetForm();
      return say("Refusé — aucune place créée."); }
    // All the customer's seats at once (all or none); they share one payment reference.
    const d = await run(() => supabase.rpc("loadq_seat_open_many", {
      p_entry: entryId, p_first: p.seat_no, p_count: p.count, p_name: p.name, p_phone: p.phone || null,
    }).then((r) => r.data));
    if (!d?.ok) { setPending(null); return say(errText(d?.error), true); }
    const ids: string[] = d.ids ?? [];
    if (p.appCode) {
      const { data: at } = await supabase.rpc("loadq_parcel_booking_attach", { p_code: p.appCode, p_seat_ids: ids });
      if (!at?.ok) say("Colis créé, mais le code de l'app n'a pas été lié (prix de l'app non appliqué).", true);
    }
    if (p.disclosure?.custom_price) {
      const { data: pr } = await supabase.rpc("loadq_seat_set_price", { p_ids: ids, p_cents: p.disclosure.rate_cents });
      if (!pr?.ok) say("Place créée, mais le prix modifié n'a pas été enregistré.", true);
    }
    if (p.kind === "parcel" || p.email) {
      const { data: det } = await supabase.rpc("loadq_seat_set_details", { p_ids: ids, p_email: p.email || null, p_kind: p.kind,
        p_recipient_name: p.kind === "parcel" ? p.rName : null, p_recipient_phone: p.kind === "parcel" ? (p.rPhone || null) : null,
        p_recipient_email: p.kind === "parcel" ? (p.rEmail || null) : null });
      if (!det?.ok) say("Place créée, mais les détails du colis / courriel n'ont pas été enregistrés.", true);
      if (p.kind === "parcel") {
        const { data: pc } = await supabase.rpc("loadq_seat_set_parcel", { p_ids: ids, p_dropoff_zone: p.dropLot || null, p_address: p.dropAddr || null, p_payer: p.payer ?? null });
        if (!pc?.ok) say("Colis créé, mais le dépôt / qui paie n'a pas été enregistré.", true);
      }
      await load();
    }
    for (const id of ids) {
      await supabase.rpc("loadq_seat_record_decision", { p_seat: id, p_accepted: true, p_disclosed: p.disclosure });
    }
    setPending(null); resetForm();
    if (ids.length > 1) say(`${ids.length} places créées (n° ${(d.seat_nos ?? []).join(", ")}) — référence ${d.reference}.`);
    // Approved 2026-11-29: the passenger gets the Interac card (amount + reference) by text as
    // soon as they accept, if a number was given — one card for the whole group.
    await supabase.rpc("loadq_seat_set_intent", { p_ids: ids, p_intent: p.intent });
    // A credit on that number may already have paid the seat (2026-12-03): then no Interac card.
    const { data: chk } = await supabase.rpc("loadq_seats_for_entry", { p_entry: entryId });
    const paidByCredit = (chk?.seats ?? []).some((x: any) => ids.includes(x.id) && x.method === "credit");
    if (paidByCredit) { say("Payé avec le crédit du client — aucun paiement à encaisser."); return; }
    // Only an Interac payer gets the Interac instructions (2026-12-05).
    // Cash (parcel 2026-12-12, passenger 2026-12-14): a text with the amount to pay in cash to the driver — no Interac.
    if (p.intent === "cash" && p.phone && ids[0]) {
      const { data: tx } = await supabase.functions.invoke("loadq-seat-interac", { body: { seat_id: ids[0] } });
      say(tx?.ok
        ? (p.kind === "parcel" ? "Colis comptant — infos du chauffeur envoyées à l'expéditeur et au destinataire." : `Comptant — texto envoyé au ${p.phone} (montant à payer au chauffeur).`)
        : "Comptant — le texto n'est pas parti.", !tx?.ok);
      return;
    }
    if (p.intent === "cash") { say("Paiement comptant — encaissez avec « Comptant » quand vous recevez l'argent."); return; }
    if (p.phone && ids[0]) await sendInterac(ids[0], p.phone);
  };

  const sendInterac = async (seatId: string, phone: string) => {
    const { data, error } = await supabase.functions.invoke("loadq-seat-interac", { body: { seat_id: seatId } });
    let code = data?.error as string | undefined;
    if (error && (error as any).context?.json) { try { code = (await (error as any).context.json())?.error; } catch { /* ignore */ } }
    if (code === "driver_no_interac") return say("Ce chauffeur n'a pas d'adresse Interac — touchez son nom › Interac, puis « Renvoyer texto ».", true);
    say(error || !data?.ok ? "Instructions Interac non envoyées — réessayez avec « Renvoyer texto »." : `Instructions Interac envoyées au ${phone}.`, !!(error || !data?.ok));
  };

  // Cash, taken by the writer at the lot. Recorded against the writer, who hands it over;
  // LoadQ pays the driver for the seat like any other paid seat.
  const markCash = async (s: Seat) => {
    // 2026-12-07: for now every payment goes to the driver — « Comptant » = the driver was paid.
    if (s.to_driver) {
      if (!await ask.confirm(`${s.name ?? "Place " + s.seat_no} a payé ${money(s.fare_cents)} comptant à ${driver} ?`, { ok: `Oui, payé à ${driver}` })) return;
      const d = await run(() => supabase.rpc("loadq_seat_driver_collected", { p_seat: s.id, p_method: "cash" }).then((r) => r.data));
      if (!d?.ok) say(errText(d?.error), true); else say(`Payé à ${driver} — comptant ${money(s.fare_cents)}.`);
      return;
    }
    if (!await ask.confirm(`Avez-vous reçu ${money(s.fare_cents)} comptant de ${s.name ?? "place " + s.seat_no} ?\n\nLe montant est inscrit à votre nom — vous le remettez à Thomas.`, { ok: "Oui, reçu" })) return;
    const d = await run(() => supabase.rpc("loadq_seat_mark_paid", { p_seat: s.id, p_method: "cash", p_reference: null }).then((r) => r.data));
    if (!d?.ok) say(errText(d?.error), true); else say(`Comptant reçu — ${money(s.fare_cents)} à remettre.`);
  };

  const markPaid = async (s: Seat, method: "card" | "interac") => {
    const ref = await askPrompt(
      method === "interac"
        ? `Virement reçu${s.to_driver ? ` par ${driver}` : ""} pour ${s.name ?? "place " + s.seat_no}.\nNuméro de référence Interac (si possible) :`
        : `Marquer payé à la main pour ${s.name ?? "place " + s.seat_no}.\n` +
          `⚠ Aucune preuve Stripe ne sera attachée : le versement au chauffeur restera bloqué ` +
          `à la vérification.\nRéférence :`,
      s.reference);
    if (ref === null) return;
    const d = await run(() => supabase.rpc("loadq_seat_mark_paid", {
      p_seat: s.id, p_method: method, p_reference: ref.trim() || s.reference,
    }).then((r) => r.data));
    if (!d?.ok) say(errText(d?.error), true);
  };

  // There is no card reader at the pickup point: the passenger pays on their own phone.
  // Nobody types "paid" — the seat flips itself when Stripe confirms the charge.
  const cardLink = async (s: Seat) => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("loadq-seat-pay", { body: { seat_id: s.id } });
    setBusy(false);
    if (error || !data?.ok) return say(errText(data?.error) ?? error?.message ?? "lien impossible", true);
    setPay({ seat: s.id, url: data.url, reference: data.reference });
    setCopied(false);
  };

  const textLink = async (s: Seat, url: string) => {
    if (!s.phone) return say("Aucun numéro pour ce passager.", true);
    const { data, error } = await supabase.functions.invoke("loadq-send-sms", {
      body: {
        to: s.phone,
        body: `LoadQ — votre place (${money(s.fare_cents)}). Payez ici : ${url}\n\n`
            + `Your LoadQ seat. Pay here: ${url}`,
        kind: "pay_link", reference: s.reference,
      },
    });
    say(error || !data?.ok ? "SMS non envoyé." : `Lien envoyé au ${s.phone}.`, !!(error || !data?.ok));
  };

  // While a link is open the seat can change without us: Stripe's webhook, not this tablet,
  // is what marks it paid.
  useEffect(() => {
    if (!pay) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [pay]);
  useEffect(() => {
    if (pay && seatsPaid(car, pay.seat)) { setPay(null); say("Paiement reçu — place payée."); }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [car]);

  // « Libérer » asks why (2026-12-10, completing the MacBook's 12-07 work): the reason is stored on the seat and,
  // once seat_release_sms is on, the client gets a bilingual text with it. Codes = loadq_seat_release_reason.
  const [relFor, setRelFor] = useState<Seat | null>(null);
  const release = async (s: Seat) => {
    if (s.status === "paid") return say("Une place payée ne se libère pas ici — il faut un remboursement.", true);
    setRelFor(s);
  };
  const releaseWith = async (s: Seat, code: string) => {
    setRelFor(null);
    const d = await run(() => supabase.rpc("loadq_seat_release", { p_seat: s.id, p_reason: code }).then((r) => r.data));
    if (!d?.ok) say(errText(d?.error), true); else say(`Place ${s.seat_no} libérée.`);
  };

  // « Modifier » (2026-12-28, Thomas): fix a seat after it is entered — client, seat number, price,
  // seats added to or removed from the same booking. Server: loadq_seat_edit / loadq_seat_group_add.
  const [edit, setEdit] = useState<{ s: Seat; name: string; phone: string; email: string; no: string; price: string; add: number } | null>(null);
  const openEdit = (s: Seat) => setEdit({ s, name: s.name ?? "", phone: s.phone ?? "", email: s.email ?? "", no: String(s.seat_no), price: "", add: 1 });
  const saveEdit = async () => {
    if (!edit) return;
    const { s } = edit; const args: Record<string, unknown> = { p_seat: s.id };
    if (edit.name.trim() !== (s.name ?? "")) { if (!edit.name.trim()) return say("Le nom ne peut pas être vide.", true); args.p_name = edit.name; }
    if (edit.phone.trim() !== (s.phone ?? "")) { if (edit.phone.replace(/\D/g, "").length < 10) return say("Téléphone : 10 chiffres.", true); args.p_phone = edit.phone; }
    const em = cleanEmail(edit.email);
    if (em !== (s.email ?? "")) {
      if (em && !isValidEmail(em)) return say(BAD_EMAIL, true);
      args.p_email = em; }
    if (Number(edit.no) !== s.seat_no) args.p_seat_no = Number(edit.no);
    if (edit.price.trim()) {
      const c = Math.round(parseFloat(edit.price.replace(",", ".")) * 100);
      if (!Number.isFinite(c) || c < 0 || c > 100000) return say("Prix invalide.", true);
      args.p_cents = c; }
    if (Object.keys(args).length === 1) { setEdit(null); return; }
    const d = await run(() => supabase.rpc("loadq_seat_edit", args).then((r) => r.data));
    if (!d?.ok) return say(errText(d?.error), true);
    setEdit(null);
    say(`Modifié : ${(d.changed ?? []).join(", ")}${d.paid_skipped ? ` — ${d.paid_skipped} place(s) déjà payée(s) gardent leur prix` : ""}.`);
  };
  const addToBooking = async () => {
    if (!edit) return;
    const d = await run(() => supabase.rpc("loadq_seat_group_add", { p_seat: edit.s.id, p_count: edit.add }).then((r) => r.data));
    if (!d?.ok) return say(errText(d?.error), true);
    setEdit(null);
    say(`${edit.add} place(s) ajoutée(s) à ${edit.s.name ?? "la réservation"} (n° ${(d.seat_nos ?? []).join(", ")}) — total ${money(d.booking_total_cents ?? 0)}, réf. ${d.reference}.`);
  };

  // Choose Interac / Comptant for a seat that has no method yet (older seats, app bookings).
  const setIntent = async (s: Seat, m: "interac" | "cash") => {
    const d = await run(() => supabase.rpc("loadq_seat_set_intent", { p_ids: [s.id], p_intent: m }).then((r) => r.data));
    if (!d?.ok) say(errText(d?.error), true);
  };

  const depart = async () => {
    const live = car?.seats.length ?? 0;
    const due = car?.seats.filter((s) => s.status !== "paid") ?? [];
    const dueTxt = due.length
      ? `\n\n${due.length} place(s) non payée(s) — le chauffeur encaisse en route :\n` +
        due.map((s) => `· ${s.name ?? "place " + s.seat_no} — ${s.pay_intent === "interac" ? "Interac" : "comptant"} ${money(s.fare_cents)}`).join("\n")
      : "";
    if (!await ask.confirm(`Faire partir ${driver} avec ${live} place(s) ?${dueTxt}\n\nOn peut encore marquer payé / non payé ou déplacer un client après le départ (liste « Départs »).`)) return;
    setBusy(true);
    const { data } = await supabase.rpc("loadq_list_depart", { p_entry: entryId, p_seats: live });
    setBusy(false);
    if (!data?.ok) {
      await load();
      return say(data?.error === "unmarked_seats"
        ? "Choisissez Interac pour chaque place non payée (ou libérez-la)."
        : errText(data?.error), true);
    }
    onDeparted(data.receipt);
  };

  const seats = car?.seats ?? [];
  const byNo = new Map(seats.map((s) => [s.seat_no, s]));
  const owing = seats.filter((s) => s.status !== "paid");
  const unmarked = owing.filter((s) => !s.pay_intent);
  const paid = seats.filter((s) => s.status === "paid");
  const gross = paid.reduce((n, s) => n + s.fare_cents, 0);

  return (
    <Overlay onClose={onClose}>
      {custFor && <CustomerCard seatId={custFor} C={C} onClose={() => setCustFor(null)}
        moveOnly={limited ? { name: car?.seats.find((x) => x.id === custFor)?.name ?? "Client" } : undefined}
        onMoved={async (m) => { if (m) setCustFor(null); await load(); onChanged(); if (m) say(m); }} />}
      <div style={{ background: C.sheet, color: C.ink, borderRadius: 16, width: "min(560px, 94vw)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "15px 18px", borderBottom: `1px solid ${C.line}` }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{driver}</div>
            {contact && (contact.phone || contact.email) && (
              <div style={{ fontSize: 13, marginTop: 2, display: "flex", gap: 12, flexWrap: "wrap" }}>
                {contact.phone && <a href={`tel:${contact.phone}`} style={{ color: C.green, fontWeight: 700, textDecoration: "none" }}>
                  ☎ {contact.phone.replace(/\D/g, "").slice(-10).replace(/(\d{3})(\d{3})(\d{4})/, "$1 $2 $3")}</a>}
                {contact.email && <a href={`mailto:${contact.email}`} style={{ color: C.ink2, textDecoration: "none" }}>{contact.email}</a>}
              </div>
            )}
            <div style={{ fontSize: 12.5, color: C.ink2, marginTop: 1 }}>
              {car ? `${car.capacity} places · ${money(car.fare_cents)} la place` : "…"}
            </div>
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: C.faint, padding: 4 }}><X size={20} /></span>
        </div>

        {car?.fare_cents === 0 && (
          <Note C={C} bad>Aucun tarif n'est réglé pour cette ligne — impossible d'ouvrir une place.</Note>
        )}

        <div style={{ padding: "6px 0" }}>
          {Array.from({ length: car?.capacity ?? 0 }, (_, i) => {
            const n = i + 1; const s = byNo.get(n);
            if (adding === n) return (
              <div key={n} style={{ padding: "11px 18px", borderBottom: `1px solid ${C.ruleSoft}`, background: C.strip }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: C.ink2, marginBottom: 7 }}>PLACE {n} · SEAT {n}</div>
                <div style={{ display: "flex", background: C.sheet, border: `1px solid ${C.line}`, borderRadius: 10, padding: 3, gap: 3, marginBottom: 8 }}>
                  {(["passenger", "parcel"] as const).map((k) => (
                    <span key={k} onClick={() => setKind(k)} style={{ flex: 1, textAlign: "center", padding: "8px 0", borderRadius: 8, fontWeight: 800, fontSize: 13.5, cursor: "pointer",
                      background: kind === k ? (k === "parcel" ? PARCEL : C.ink) : "transparent", color: kind === k ? "#fff" : C.ink2 }}>
                      {k === "parcel" ? "Colis · Parcel" : "Passager · Passenger"}</span>
                  ))}
                </div>
                {kind === "passenger" ? (<>
                  <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setPicked(false); }} placeholder="Nom du passager · Passenger name" style={inp(C)} />
                  <input value={phone} onChange={(e) => { setPhone(e.target.value); setPicked(false); }} placeholder="Téléphone · Phone"
                    inputMode="tel" style={{ ...inp(C), marginTop: 7 }} />
                  {sugg.length > 0 && (
                    <div style={{ marginTop: 6, border: `1px solid ${C.line}`, borderRadius: 10, overflow: "hidden", background: C.sheet }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: C.faint, padding: "6px 10px 2px" }}>CLIENT CONNU · KNOWN CLIENT — touchez pour remplir</div>
                      {sugg.map((c) => (
                        <div key={c.id} onClick={() => pick(c)} style={{ padding: "8px 10px", borderTop: `1px solid ${C.ruleSoft}`, cursor: "pointer" }}>
                          <b>{c.name}</b>
                          <span style={{ color: C.ink2, fontSize: 13 }}> · {(c.phone ?? "").replace(/(\d{3})(\d{3})(\d{4})/, "$1 $2 $3")}{c.email ? ` · ${c.email}` : ""} · {c.trips} voyage{c.trips > 1 ? "s" : ""}</span>
                        </div>))}
                    </div>)}
                  <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Courriel · Email"
                    inputMode="email" type="email" autoCapitalize="none" style={{ ...inp(C), marginTop: 7 }} />
                </>) : (<>
                  <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "2px 0 5px" }}>CODE DE L'APP (SI LE CLIENT EN A UN) · APP CODE</div>
                  <div style={{ display: "flex", gap: 7, marginBottom: 6 }}>
                    <input value={appCode} onChange={(e) => { setAppCode(e.target.value.toUpperCase()); setAppBooking(null); }} placeholder="P-1234"
                      autoCapitalize="characters" onKeyDown={(e) => { if (e.key === "Enter") loadAppCode(); }} style={{ ...inp(C), flex: 1, letterSpacing: 2, fontWeight: 800 }} />
                    <button onClick={loadAppCode} style={{ ...btn(C, "dark"), background: PARCEL, borderColor: PARCEL }}>Remplir · Fill</button>
                  </div>
                  {appBooking && (
                    <div style={{ fontSize: 12.5, color: C.ink, background: C.sheet, border: `1px solid ${PARCEL}`, borderRadius: 9, padding: "7px 10px", marginBottom: 8 }}>
                      <b>{appBooking.code}</b> · {{ envelope: "enveloppe", box: "boîte", large: "grand" }[appBooking.size] ?? appBooking.size} · vers <b>{appBooking.to_label}</b> · prix de l'app <b>{(appBooking.price_cents / 100).toFixed(2).replace(".", ",")} $</b>
                      {appBooking.note ? <> · note : {appBooking.note}</> : null}
                    </div>
                  )}
                  <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "2px 0 5px" }}>EXPÉDITEUR · SENDER</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 7 }}>
                    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom · Name" style={inp(C)} />
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Téléphone · Phone" inputMode="tel" style={inp(C)} />
                  </div>
                  <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Courriel (facultatif) · Email (optional)"
                    inputMode="email" type="email" autoCapitalize="none" style={{ ...inp(C), marginTop: 7 }} />
                  <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "9px 0 5px" }}>DESTINATAIRE · RECIPIENT</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 7 }}>
                    <input value={rName} onChange={(e) => setRName(e.target.value)} placeholder="Nom · Name" style={inp(C)} />
                    <input value={rPhone} onChange={(e) => setRPhone(e.target.value)} placeholder="Téléphone · Phone" inputMode="tel" style={inp(C)} />
                  </div>
                  <input value={rEmail} onChange={(e) => setREmail(e.target.value)} placeholder="Courriel (facultatif) · Email (optional)"
                    inputMode="email" type="email" autoCapitalize="none" style={{ ...inp(C), marginTop: 7 }} />
                  <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "9px 0 5px" }}>DÉPÔT · DROP-OFF</div>
                  <select value={dropLot} onChange={(e) => setDropLot(e.target.value)} style={inp(C)}>
                    <option value="">Lot LoadQ · LoadQ lot…</option>
                    {lots.map((l) => <option key={l.id} value={l.id}>{l.name}{l.address ? ` — ${l.address}` : ""}</option>)}
                  </select>
                  <input value={dropAddr} onChange={(e) => setDropAddr(e.target.value)}
                    onBlur={() => setDropAddr((a) => a.replace(/(\d{2,})(\p{L}{2,})/gu, "$1 $2").replace(/\s+/g, " ").trim())} placeholder="Adresse précise, si le client la demande · Exact address, if asked"
                    style={{ ...inp(C), marginTop: 7 }} />
                  <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "9px 0 5px" }}>QUI PAIE · WHO PAYS</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {([["sender", "Expéditeur · Sender"], ["recipient", "Destinataire · Recipient"], ["split", "Partagé · Split"]] as const).map(([k, l]) => (
                      <span key={k} onClick={() => setPayer(k)} style={{ padding: "8px 11px", borderRadius: 9, fontWeight: 800, fontSize: 13, cursor: "pointer",
                        border: `1.5px solid ${payer === k ? PARCEL : C.line}`, background: payer === k ? PARCEL : C.sheet, color: payer === k ? "#fff" : C.ink }}>{l}</span>))}
                  </div>
                </>)}
                {(() => {
                  const free = (car?.capacity ?? 0) - (car?.seats.length ?? 0);   // the panel only lists live seats
                  const step = (dlt: number) => setCount((c) => Math.max(1, Math.min(free, c + dlt)));
                  const b = { width: 44, height: 40, borderRadius: 9, border: `1px solid ${C.line}`, background: C.sheet, color: C.ink,
                    fontSize: 22, fontWeight: 800, cursor: "pointer" } as const;
                  return (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 9 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: C.ink2, flex: 1 }}>{kind === "parcel" ? "Places pour ce colis · Seats for this parcel" : "Nombre de places · Seats"}</span>
                      <button onClick={() => step(-1)} style={b} disabled={count <= 1}>−</button>
                      <span style={{ minWidth: 28, textAlign: "center", fontSize: 19, fontWeight: 800 }}>{count}</span>
                      <button onClick={() => step(1)} style={b} disabled={count >= free}>+</button>
                      <span style={{ fontSize: 12.5, color: C.faint }}>/ {free} libres · free</span>
                    </div>
                  );
                })()}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: C.ink2, flex: "1 1 120px" }}>Paiement · Payment</span>
                  {(["interac"] as const).map((m) => (
                    <span key={m} onClick={() => setPayIntent(m)} style={{ padding: "9px 14px", borderRadius: 9, fontWeight: 800, fontSize: 14, cursor: "pointer",
                      border: `1.5px solid ${payIntent === m ? (m === "interac" ? AZURE : C.green) : C.line}`,
                      background: payIntent === m ? (m === "interac" ? AZURE : C.green) : C.sheet, color: payIntent === m ? "#fff" : C.ink }}>
                      Interac</span>))}
                  <span style={{ fontSize: 11.5, color: C.faint, flex: "1 1 100%" }}>Pas de comptant (règle du permis de la Ville) · No cash (City licence rule)</span>
                </div>
                {canPrice && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: C.ink2, flex: "1 1 120px" }}>Prix par place, avant taxes · Price per seat, before tax</span>
                    <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal"
                      placeholder={car ? (car.fare_cents / 100).toFixed(2).replace(".", ",") : ""}
                      style={{ width: 90, padding: "9px 10px", borderRadius: 9, border: `1.5px solid ${price.trim() ? C.ink : C.line}`, fontSize: 15, fontWeight: 800, background: C.sheet, color: C.ink, textAlign: "right" }} />
                    <span style={{ fontSize: 14, fontWeight: 700 }}>$</span>
                    {price.trim() && Number.isFinite(parseFloat(price.replace(",", "."))) && (
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: C.ink2 }}>
                        + taxes{taxRate ? ` = ${money(Math.round(parseFloat(price.replace(",", ".")) * 100 * (1 + taxRate)))}` : ""}</span>)}
                    {price.trim() && <span onClick={() => setPrice("")} style={{ fontSize: 12.5, color: C.faint, cursor: "pointer" }}>prix normal</span>}
                  </div>)}
                <div style={{ display: "flex", gap: 8, marginTop: 9 }}>
                  <button disabled={busy} onClick={() => openSeat(n)} style={kind === "parcel" ? { ...btn(C, "dark"), background: PARCEL, borderColor: PARCEL } : btn(C, "dark")}>{kind === "parcel" ? "Ajouter le colis · Add parcel" : "Ajouter · Add"}</button>
                  <button onClick={resetForm} style={btn(C, "ghost")}>Annuler · Cancel</button>
                </div>
              </div>
            );
            if (!s) return (
              <div key={n} onClick={() => car?.fare_cents ? setAdding(n) : null}
                style={{ display: "flex", alignItems: "center", gap: 11, padding: "12px 18px",
                  borderBottom: `1px solid ${C.ruleSoft}`, cursor: car?.fare_cents ? "pointer" : "default", opacity: car?.fare_cents ? 1 : .4 }}>
                <Dot C={C} kind="empty">{n}</Dot>
                <span style={{ color: C.faint, fontSize: 14 }}>Place libre — toucher pour remplir · Free seat — tap to fill</span>
              </div>
            );
            return (
              <div key={n}>
                <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "11px 18px", flexWrap: "wrap",
                  borderBottom: pay?.seat === s.id ? "none" : `1px solid ${C.ruleSoft}` }}>
                <Dot C={C} kind={s.status === "paid" ? "paid" : "owing"}>{n}</Dot>
                <div style={{ flex: "1 1 170px", minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {/* limited writer (Yannick, 2026-12-12): registers and marks paid, but no client card */}
                    <span onClick={() => setCustFor(s.id)} title={limited ? "Transférer vers une autre voiture" : "Voir le client"}
                      style={{ cursor: "pointer", textDecoration: "underline", textDecorationColor: C.line, textUnderlineOffset: 3 }}>{s.name ?? `Place ${n}`}</span>
                    {s.kind === "parcel" && <span style={{ fontSize: 10, fontWeight: 800, color: "#fff", background: PARCEL, borderRadius: 5, padding: "1.5px 6px", marginLeft: 7 }}>COLIS</span>}
                    {s.channel === "app" && <span style={{ fontSize: 10, fontWeight: 800, color: C.ink2, background: C.strip, border: `1px solid ${C.line}`, borderRadius: 5, padding: "1.5px 6px", marginLeft: 7 }}>APP</span>}
                  </div>
                  {s.kind === "parcel" && s.recipient_name && (
                    <div style={{ fontSize: 12.5, color: PARCEL, fontWeight: 700, marginTop: 1 }}>→ {s.recipient_name}{s.recipient_phone ? ` · ${s.recipient_phone}` : ""}</div>)}
                  {s.kind === "parcel" && (s.parcel_dropoff || s.parcel_address || s.parcel_payer) && (
                    <div style={{ fontSize: 12, color: C.ink2, marginTop: 1 }}>
                      Dépôt : <b>{s.parcel_address || s.parcel_dropoff || "—"}</b>{s.parcel_address && s.parcel_dropoff ? ` (lot ${s.parcel_dropoff})` : ""}
                      {s.parcel_eta && <> · Livraison estimée : <b>{new Date(s.parcel_eta).toLocaleString("fr-CA", { timeZone: "America/Toronto", weekday: "short", hour: "2-digit", minute: "2-digit" }).replace(/(\d{1,2}):(\d{2})/, "$1 h $2")}</b></>}
                      {s.parcel_payer && <> · Payé par : <b>{{ sender: "l'expéditeur", recipient: "le destinataire", split: "les deux (partagé)" }[s.parcel_payer]}</b></>}
                    </div>)}
                  <div style={{ fontSize: 12, color: C.ink2, marginTop: 1 }}>
                    {s.status === "paid"
                      ? <>{s.to_driver ? `Payé à ${driver}` : "Payé"} {s.method === "card" ? "par carte" : s.method === "cash" ? "comptant" : s.method === "credit" ? "par crédit" : "par Interac"} · <code>{s.reference}</code></>
                      : s.pay_intent === "interac"
                        ? <><b style={{ color: C.amber }}>Interac à {s.to_driver ? driver : "LoadQ"} — en attente</b> · {money(s.fare_cents)} · réf. <code>{s.reference}</code></>
                        : s.pay_intent === "cash"
                          ? <><b style={{ color: C.amber }}>Comptant à {s.to_driver ? driver : "l'écrivain"} — à payer</b> · {money(s.fare_cents)} · réf. <code>{s.reference}</code></>
                          : <>À encaisser · {money(s.fare_cents)} · réf. <code>{s.reference}</code></>}
                  </div>
                </div>
                {s.status === "paid" ? (
                  <span style={{ color: C.green, display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 800 }}>
                    <Check size={15} /> {money(s.fare_cents)}
                    {!departed && <Mini C={C} label="Modifier" title="Modifier la place" onClick={() => openEdit(s)}><Pencil size={15} /></Mini>}
                  </span>
                ) : (
                  <div style={{ display: "flex", gap: 6, alignItems: "stretch", flexWrap: "wrap", justifyContent: "flex-end", marginLeft: "auto" }}>
                    {/* Only the buttons for the method chosen at registration (Thomas, 2026-12-07).
                        Card stays available to everyone; no method yet → choose one first. */}
                    {!s.to_driver && <PayBtn C={C} title="Carte — créer le lien de paiement" onClick={() => cardLink(s)} />}
                    {s.pay_intent === "interac" && <>
                      <Mini C={C} label="Interac reçu" title="Marquer payé : virement Interac reçu (sans la référence)" onClick={() => markPaid(s, "interac")}><Smartphone size={15} /></Mini>
                      {s.phone && <Mini C={C} label="Renvoyer texto" title="Renvoyer la carte Interac par texto au passager" onClick={() => sendInterac(s.id, s.phone!)}><MessageSquare size={15} /></Mini>}
                    </>}
                    {s.pay_intent === "cash" &&
                      <Mini C={C} label="Comptant" title={s.to_driver ? `Payé comptant à ${driver}` : "Payé comptant (reçu par l'écrivain)"} onClick={() => markCash(s)}><Banknote size={15} /></Mini>}
                    {!s.pay_intent && <>
                      <Mini C={C} label="→ Interac" title="Paiement prévu : Interac (le chauffeur encaisse en route)" onClick={() => setIntent(s, "interac")}><Smartphone size={15} /></Mini>
                    </>}
                    <Mini C={C} label="Modifier" title="Modifier la place : client, n°, prix, places" onClick={() => openEdit(s)}><Pencil size={15} /></Mini>
                    <Mini C={C} label="Libérer" title="Libérer la place" danger onClick={() => release(s)}><Trash2 size={15} /></Mini>
                  </div>
                )}
                </div>
                {pay?.seat === s.id && (
                  <div style={{ padding: "11px 18px 13px 59px", background: C.strip, borderBottom: `1px solid ${C.ruleSoft}` }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 7 }}>
                      Lien de paiement — {money(s.fare_cents)}
                    </div>
                    <div style={{ fontSize: 11.5, color: C.ink2, wordBreak: "break-all", background: C.sheet,
                      border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 10px" }}>{pay.url}</div>
                    <div style={{ display: "flex", gap: 7, marginTop: 9, flexWrap: "wrap" }}>
                      <button onClick={() => { navigator.clipboard?.writeText(pay.url); setCopied(true); }}
                        style={btn(C, "ghost")}><Copy size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
                        {copied ? "Copié" : "Copier"}</button>
                      {s.phone && <button disabled={busy} onClick={() => textLink(s, pay.url)} style={btn(C, "dark")}>
                        Texter au {s.phone}</button>}
                      <button onClick={() => setPay(null)} style={btn(C, "ghost")}>Fermer</button>
                    </div>
                    <div style={{ fontSize: 11.5, color: C.ink2, marginTop: 9, lineHeight: 1.5 }}>
                      Le passager paie sur son téléphone. <b>Ne marquez rien à la main</b> — la place
                      passe à « payé » d'elle-même dès que Stripe confirme, et c'est cette
                      confirmation qui sert de preuve au moment de payer le chauffeur.
                      Le lien expire dans 30 minutes.
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ padding: "13px 18px", borderTop: `1px solid ${C.line}`, background: C.strip }}>
          {/* 2026-12-07: for now every payment goes to the driver — say who holds the money. */}
          {(() => {
            const sum = (l: Seat[]) => l.reduce((n, s) => n + s.fare_cents, 0);
            const pd = paid.filter((s) => s.to_driver), pl = paid.filter((s) => !s.to_driver);
            const fees = paid.reduce((n, s) => n + (s.fee_cents ?? 0), 0);
            const allDriver = seats.length > 0 && seats.every((s) => s.to_driver || s.status === "paid" && s.method === "credit");
            return (<>
              {pd.length > 0 && <Row C={C} k={`Payé à ${driver} · ${pd.length} place(s)`} v={money(sum(pd))} />}
              {pl.length > 0 && <Row C={C} k={`Payé à LoadQ · ${pl.length} place(s)`} v={money(sum(pl))} />}
              {owing.length > 0 && <Row C={C} k={`À payer à ${owing.every((s) => s.to_driver) ? driver : "encaisser"} · ${owing.length} place(s)`} v={money(sum(owing))} dim />}
              {fees > 0 && <Row C={C} k="Frais LoadQ" v={"−" + money(fees)} dim />}
              {pl.length > 0 && <Row C={C} k="LoadQ versera au chauffeur" v={money(Math.max(0, sum(pl) - fees))} big />}
              <div style={{ fontSize: 11.5, color: C.ink2, lineHeight: 1.5, marginTop: 8 }}>
                {allDriver
                  ? <>Pour le moment, les clients paient <b>{driver}</b> directement — Interac ou comptant. Aucun frais LoadQ.</>
                  : <>Le frais est <b>pris dans le tarif, non ajouté</b>. Ce qui est payé à LoadQ est versé au chauffeur après le départ.</>}
              </div>
            </>);
          })()}
        </div>

        <div style={{ padding: "13px 18px", borderTop: `1px solid ${C.line}` }}>
          {unmarked.length > 0 ? (
            <div style={{ fontSize: 12.5, color: C.red, fontWeight: 700, marginBottom: 9 }}>
              {unmarked.length} place(s) sans mode de paiement — choisissez Interac pour partir.
            </div>
          ) : owing.length > 0 && (
            <div style={{ fontSize: 12.5, color: C.amber, fontWeight: 700, marginBottom: 9 }}>
              {owing.length} place(s) à encaisser en route ({money(owing.reduce((n, s) => n + s.fare_cents, 0))}) — la voiture peut partir.
            </div>
          )}
          {!departed && <button disabled={busy || unmarked.length > 0 || seats.length === 0} onClick={depart}
            style={{ ...btn(C, "dark"), width: "100%", padding: "13px 0", fontSize: 15,
              opacity: busy || unmarked.length > 0 || seats.length === 0 ? .4 : 1 }}>
            Partir — {money(gross)} payé{owing.length ? ` · ${money(owing.reduce((n, s) => n + s.fare_cents, 0))} en route` : ""}
          </button>}
          {departed && <div style={{ fontSize: 12.5, color: C.ink2, fontWeight: 700 }}>Voiture déjà partie — modifiable 3 h après le départ.</div>}
        </div>

        {msg && <Note C={C} bad={msg.bad}>{msg.t}</Note>}

        {edit && (() => {
          const grp = seats.filter((x) => x.reference === edit.s.reference);
          const free = (car?.capacity ?? 0) - seats.length;
          const isPaid = edit.s.status === "paid";
          const L = ({ children }: { children: React.ReactNode }) => <div style={{ fontSize: 11, fontWeight: 800, color: C.ink2, margin: "10px 0 5px" }}>{children}</div>;
          return (
          <div onClick={() => setEdit(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: C.sheet, color: C.ink, borderRadius: 14, width: "min(440px,94vw)", maxHeight: "92vh", overflowY: "auto", padding: "14px 16px" }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>Modifier la place {edit.s.seat_no} · Edit seat</div>
              <div style={{ fontSize: 12.5, color: C.ink2, marginTop: 2 }}>
                Réf. <code>{edit.s.reference}</code> · {grp.length} place{grp.length > 1 ? "s" : ""} dans cette réservation{isPaid ? " · payée" : ""}</div>

              <L>CLIENT{grp.length > 1 ? " (toute la réservation)" : ""}</L>
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Nom · Name" style={inp(C)} />
              <input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} placeholder="Téléphone · Phone" inputMode="tel" style={{ ...inp(C), marginTop: 7 }} />
              <input value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} placeholder="Courriel · Email" inputMode="email" type="email" autoCapitalize="none" style={{ ...inp(C), marginTop: 7 }} />

              <L>NUMÉRO DE PLACE · SEAT NUMBER</L>
              <select value={edit.no} onChange={(e) => setEdit({ ...edit, no: e.target.value })} style={inp(C)}>
                {Array.from({ length: car?.capacity ?? 0 }, (_, i) => i + 1).map((n) => {
                  const o = byNo.get(n);
                  return <option key={n} value={n}>Place {n}{o && o.id !== edit.s.id ? ` — échanger avec ${o.name ?? "place " + n}` : n === edit.s.seat_no ? " (actuelle)" : " — libre"}</option>;
                })}
              </select>

              {canPrice && !isPaid && (<>
                <L>PRIX PAR PLACE, AVANT TAXES{grp.length > 1 ? " (toute la réservation)" : ""}</L>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} inputMode="decimal" placeholder="inchangé"
                    style={{ ...inp(C), width: 120, textAlign: "right", fontWeight: 800 }} />
                  <span style={{ fontWeight: 700 }}>$</span>
                  <span style={{ fontSize: 12.5, color: C.ink2 }}>actuel {money(edit.s.fare_cents)} taxes incl.{edit.price.trim() && taxRate ? ` → ${money(Math.round(parseFloat(edit.price.replace(",", ".")) * 100 * (1 + taxRate)))} + suppl.` : ""}</span>
                </div></>)}
              {isPaid && <div style={{ fontSize: 12, color: C.faint, marginTop: 8 }}>Place payée : le prix ne change plus (remboursement ou crédit si besoin).</div>}

              <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                <button disabled={busy} onClick={saveEdit} style={{ ...btn(C, "dark"), flex: 2 }}>Enregistrer · Save</button>
                <button onClick={() => setEdit(null)} style={{ ...btn(C, "ghost"), flex: 1 }}>Annuler</button>
              </div>

              <L>AJOUTER DES PLACES À CETTE RÉSERVATION · ADD SEATS</L>
              {free > 0 ? (
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <button onClick={() => setEdit({ ...edit, add: Math.max(1, edit.add - 1) })} style={{ ...btn(C, "ghost"), padding: "8px 14px" }} disabled={edit.add <= 1}>−</button>
                  <span style={{ minWidth: 24, textAlign: "center", fontSize: 18, fontWeight: 800 }}>{edit.add}</span>
                  <button onClick={() => setEdit({ ...edit, add: Math.min(free, edit.add + 1) })} style={{ ...btn(C, "ghost"), padding: "8px 14px" }} disabled={edit.add >= free}>+</button>
                  <button disabled={busy} onClick={addToBooking} style={{ ...btn(C, "dark"), flex: 1 }}>Ajouter {edit.add} · même prix</button>
                </div>) : <div style={{ fontSize: 12.5, color: C.faint }}>Voiture pleine.</div>}

              {!isPaid && (<>
                <L>RETIRER CETTE PLACE · REMOVE THIS SEAT</L>
                <button onClick={() => { const s = edit.s; setEdit(null); release(s); }} style={{ ...btn(C, "ghost"), width: "100%", color: C.red }}>
                  Libérer la place {edit.s.seat_no}{grp.length > 1 ? ` (les ${grp.length - 1} autres restent)` : ""}</button></>)}
            </div>
          </div>);
        })()}

        {relFor && (
          <div onClick={() => setRelFor(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: C.sheet, color: C.ink, borderRadius: 14, width: "min(420px,94vw)", padding: "14px 16px" }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>Libérer la place {relFor.seat_no} — {relFor.name ?? "sans nom"}</div>
              <div style={{ fontSize: 12.5, color: C.ink2, margin: "3px 0 10px" }}>Pourquoi ? · Why?</div>
              {RELEASE_REASONS.map(([code, fr, en]) => (
                <div key={code} onClick={() => releaseWith(relFor, code)}
                  style={{ padding: "10px 12px", border: `1px solid ${C.line}`, borderRadius: 10, marginBottom: 6, cursor: "pointer" }}>
                  <b>{fr}</b> <span style={{ color: C.faint, fontSize: 12.5 }}>· {en}</span></div>))}
              <button onClick={() => setRelFor(null)} style={{ ...btn(C, "ghost"), width: "100%", marginTop: 4 }}>Annuler · Cancel</button>
            </div>
          </div>)}

        {pending && (
          <Disclosure C={C} p={pending} busy={busy}
            onDecide={confirmSeat} onCancel={() => setPending(null)} />
        )}
      </div>
    </Overlay>
  );
}

// What the passenger must see before agreeing, and the two buttons that record their answer.
// Refusing is a real outcome the by-law asks us to keep, not just a way to close a dialog.
function Disclosure({ C, p, busy, onDecide, onCancel }: {
  C: Pal; p: { seat_no: number; name: string; count: number; disclosure: any }; busy: boolean;
  onDecide: (accepted: boolean) => void; onCancel: () => void;
}) {
  const d = p.disclosure;
  const car = [d.year, d.make, d.model].filter(Boolean).join(" ");
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 70,
      display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div style={{ background: C.sheet, color: C.ink, borderRadius: 14, width: "min(420px,94vw)",
        maxHeight: "92vh", overflowY: "auto", padding: "16px 18px" }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: C.ink2, letterSpacing: .4 }}>
          À MONTRER AU PASSAGER · SHOW THE PASSENGER
        </div>
        <div style={{ fontSize: 17, fontWeight: 800, margin: "3px 0 12px" }}>
          {p.count > 1 ? `${p.count} places` : `Place ${p.seat_no}`} · {p.name}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
          {d.driver_photo
            ? <img src={d.driver_photo} alt="" width={50} height={50}
                   style={{ borderRadius: "50%", objectFit: "cover", flex: "none" }} />
            : <div style={{ width: 50, height: 50, borderRadius: "50%", background: C.strip,
                border: `1px solid ${C.line}`, display: "grid", placeItems: "center",
                flex: "none", fontWeight: 800, color: C.ink2 }}>{d.driver_first?.[0] ?? "?"}</div>}
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{d.driver_first}</div>
            <div style={{ color: C.ink2, fontSize: 13 }}>
              {car}{d.colour ? ` · ${d.colour}` : ""}
            </div>
            {d.plate && <div style={{ display: "inline-block", marginTop: 3,
              border: `1.5px solid ${C.ink}`, borderRadius: 4, padding: "0 7px",
              fontWeight: 800, letterSpacing: 1, fontSize: 13 }}>{d.plate}</div>}
          </div>
        </div>

        <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 9 }}>
          <Row C={C} k="Tarif · Rate" v={money(d.rate_cents ?? 0)} />
          {(d.tax_cents ?? 0) > 0 && <Row C={C} k={`${d.tax_label_fr ?? "TVH 13 %"} · ${d.tax_label_en ?? "HST 13%"}`} v={money(d.tax_cents)} />}
          <Row C={C} k="Supplément · Surcharge" v={money(d.surcharge_cents ?? 0)} />
          <Row C={C} k="Trajet · Route" v={`${d.origin ?? ""} → ${d.destination ?? ""}`} />
          {d.distance_km != null && (
            <Row C={C} k="Distance · durée" v={`${d.distance_km} km · ${d.duration_minutes} min`} />
          )}
          {p.count > 1 && <Row C={C} k="Places · Seats" v={`× ${p.count}`} />}
          <Row C={C} k={p.count > 1 ? "Total estimé (toutes les places) · Estimate" : "Total estimé · Estimate"} v={money((d.estimate_cents ?? 0) * p.count)} big />
        </div>

        <div style={{ display: "flex", gap: 9, marginTop: 14 }}>
          <button disabled={busy} onClick={() => onDecide(true)}
            style={{ ...btn(C, "dark"), flex: 2, padding: "13px 0", background: "#1F8A55",
                     border: "1px solid #1F8A55", color: "#fff" }}>
            Accepté · Accepted
          </button>
          <button disabled={busy} onClick={() => onDecide(false)}
            style={{ ...btn(C, "ghost"), flex: 1, padding: "13px 0", color: C.red }}>
            Refusé · Declined
          </button>
        </div>
        <button onClick={onCancel} style={{ ...btn(C, "ghost"), width: "100%", marginTop: 7,
          padding: "9px 0", border: "none", color: C.faint }}>Annuler · Cancel</button>
      </div>
    </div>
  );
}

// ── the frozen record, shown the moment the car goes ──────────────────────────────────────
export function DepartureReceipt({ receipt, entryId, C, onClose }: {
  receipt: any; entryId: string; C: Pal; onClose: () => void;
}) {
  const [sent, setSent] = useState<string | null>(receipt?.receipt_sent_at ?? null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const r = receipt ?? {};

  const send = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("loadq-driver-receipt", { body: { entry_id: entryId } });
    setBusy(false);
    if (error || !data?.ok) return setMsg(data?.error ?? error?.message ?? "envoi impossible");
    setSent(new Date().toISOString());
    setMsg(`Reçu envoyé à ${r.driver ?? "le chauffeur"}.`);
  };

  return (
    <Overlay onClose={onClose}>
      <div style={{ background: C.sheet, color: C.ink, borderRadius: 16, width: "min(460px, 94vw)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ padding: "16px 18px 13px", borderBottom: `1px solid ${C.line}` }}>
          <Wordmark on="#FFFFFF" size={19} />
          <div style={{ fontSize: 12.5, color: C.ink2, marginTop: 2 }}>Départ enregistré · {r.driver}</div>
        </div>
        <div style={{ padding: "13px 18px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "9px 16px", fontSize: 12.5, borderBottom: `1px solid ${C.line}` }}>
          <Meta C={C} k="Date et heure" v={fmt(r.departed_at)} />
          <Meta C={C} k="Trajet" v={`${r.zone ?? "—"} → ${r.destination ?? "—"}`} />
          <Meta C={C} k="Véhicule" v={r.vehicle ?? "—"} />
          <Meta C={C} k="Plaque" v={r.plate ?? "—"} />
        </div>
        <div style={{ padding: "12px 18px" }}>
          <Row C={C} k={`Payé · ${r.paid_seats ?? r.seats ?? 0} place(s)`} v={money(r.gross_cents ?? 0)} />
          {(r.to_driver_cents ?? 0) > 0 && <Row C={C} k={`Dont payé directement à ${r.driver ?? "le chauffeur"}`} v={money(r.to_driver_cents)} dim />}
          {(r.owing_cents ?? 0) > 0 && <Row C={C} k={`À encaisser en route par ${r.driver ?? "le chauffeur"}`} v={money(r.owing_cents)} dim />}
          <Row C={C} k="Frais LoadQ" v={"−" + money(r.fee_cents ?? 0)} dim />
          <Row C={C} k="LoadQ versera au chauffeur" v={money(Math.max(0, (r.gross_cents ?? 0) - (r.to_driver_cents ?? 0) - (r.fee_cents ?? 0)))} big />
          <div style={{ fontSize: 11.5, color: C.ink2, marginTop: 7, lineHeight: 1.5 }}>
            Dont {money(r.fee_tax_cents ?? 0)} de {r.tax_label ?? "taxe"} contenue dans le frais.
            Ce montant est figé : changer un réglage plus tard ne le modifiera pas.
          </div>
        </div>
        <div style={{ padding: "13px 18px", borderTop: `1px solid ${C.line}` }}>
          <button disabled={busy} onClick={send} style={{ ...btn(C, sent ? "ghost" : "dark"), width: "100%", padding: "12px 0" }}>
            {sent ? "Renvoyer le reçu au chauffeur" : "Envoyer le reçu au chauffeur"}
          </button>
          {msg && <div style={{ fontSize: 12.5, color: C.ink2, marginTop: 9, textAlign: "center" }}>{msg}</div>}
          <button onClick={onClose} style={{ ...btn(C, "ghost"), width: "100%", padding: "11px 0", marginTop: 8 }}>Fermer</button>
        </div>
      </div>
    </Overlay>
  );
}

// ── small pieces ──────────────────────────────────────────────────────────────────────────
function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)",
      display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}
// The seat number sits beside the glyph rather than inside it: the glyph is a seat, not a
// badge, and the app draws it the same way.
function Dot({ C, kind, children }: { C: Pal; kind: "paid" | "owing" | "empty"; children: React.ReactNode }) {
  const col = kind === "paid" ? C.green : kind === "owing" ? C.amber : C.line;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "none", width: 42 }}>
      <SeatGlyph w={22} state={kind === "empty" ? "free" : kind}
        color={{ paid: C.green, owing: C.amber, free: C.line }} />
      <span style={{ fontWeight: 800, fontSize: 11.5, color: col }}>{children}</span>
    </span>
  );
}
function Row({ C, k, v, big, dim }: { C: Pal; k: string; v: string; big?: boolean; dim?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline",
      padding: big ? "8px 0 2px" : "3px 0", borderTop: big ? `1px solid ${C.line}` : undefined, marginTop: big ? 6 : 0 }}>
      <span style={{ fontSize: big ? 14 : 12.5, color: dim ? C.ink2 : C.ink, fontWeight: big ? 700 : 400 }}>{k}</span>
      <span style={{ fontSize: big ? 17 : 13, fontWeight: big ? 800 : 600, color: dim ? C.red : C.ink, fontVariantNumeric: "tabular-nums" }}>{v}</span>
    </div>
  );
}
function Meta({ C, k, v }: { C: Pal; k: string; v: string }) {
  return (<div><div style={{ fontSize: 10, letterSpacing: .5, textTransform: "uppercase", color: C.faint }}>{k}</div>
    <div style={{ fontWeight: 600, marginTop: 1 }}>{v}</div></div>);
}
// Actions are azure across the product; green is reserved for a settled state, which is why
// the button that ASKS for money is not the colour that means "paid".

// Collecting the money is the whole job of this row, so it gets the only coloured control.
//
// The icon is a CARD, deliberately. A coin or a banknote would be the one thing this button
// never means: LoadQ does not take cash, and loadq_seat_mark_paid rejects it outright. It
// creates a Stripe card link, so it shows a card.
function PayBtn({ C, onClick, title }: { C: Pal; onClick: () => void; title: string }) {
  return (
    <span title={title} onClick={onClick}
      style={{ minWidth: 58, height: 46, boxSizing: "border-box", padding: "5px 10px 4px", borderRadius: 9,
        background: AZURE + "1A", border: `1.5px solid ${AZURE}`, color: AZURE,
        display: "inline-flex", flexDirection: "column", alignItems: "center",
        justifyContent: "center", gap: 2, cursor: "pointer" }}>
      <CreditCard size={18} />
      <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: .3 }}>PAYER</span>
    </span>
  );
}

function Mini({ C, children, onClick, title, danger, label }: { C: Pal; children: React.ReactNode; onClick: () => void; title: string; danger?: boolean; label?: string }) {
  return (
    <span title={title} onClick={onClick}
      style={{ minWidth: 52, height: 46, boxSizing: "border-box", padding: "5px 8px 4px", borderRadius: 9, border: `1px solid ${C.line}`,
        display: "inline-flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        gap: 1, cursor: "pointer", color: danger ? C.red : C.ink }}>
      {children}
      {label && <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: .2, whiteSpace: "nowrap" }}>{label}</span>}
    </span>
  );
}
function Note({ C, children, bad }: { C: Pal; children: React.ReactNode; bad?: boolean }) {
  return (<div style={{ margin: "0 18px 13px", padding: "9px 11px", borderRadius: 9, fontSize: 12.5, lineHeight: 1.5,
    background: bad ? "#FEF2F2" : C.strip, border: `1px solid ${bad ? "#FEE2E2" : C.line}`, color: bad ? "#991B1B" : C.ink2 }}>{children}</div>);
}
const inp = (C: Pal) => ({ width: "100%", padding: "10px 11px", borderRadius: 9, border: `1px solid ${C.line}`,
  background: C.sheet, color: C.ink, fontSize: 15, outline: "none" } as const);
const btn = (C: Pal, k: "dark" | "ghost") => ({
  border: k === "dark" ? "none" : `1px solid ${C.line}`, borderRadius: 10, padding: "10px 15px",
  background: k === "dark" ? C.ink : "transparent", color: k === "dark" ? C.sheet : C.ink,
  fontSize: 14, fontWeight: 700, cursor: "pointer" } as const);
const fmt = (s?: string) => s ? new Date(s).toLocaleString("fr-CA", { dateStyle: "medium", timeStyle: "short" }) : "—";

// The database speaks in codes so it can be checked; the sheet speaks to a person.
export function errText(e?: string) {
  return ({
    seat_taken: "Cette place est déjà prise.",
    departed_over_3h: "Parti depuis plus de 3 h — seul l'administrateur principal peut encore ajouter ou retirer un client.",
    seat_is_paid: "Une place payée ne se libère pas — il faut un remboursement.",
    bad_method: "Mode de paiement inconnu.",
    not_enough_seats: "Pas assez de places libres dans cette voiture.",
    bad_count: "Nombre de places invalide.",
    cash_writer_only: "Seul un écrivain de la feuille peut recevoir du comptant.",
    no_fare_for_route: "Aucun tarif réglé pour cette ligne.",
    no_vehicle_on_entry: "Ce chauffeur n'a pas de véhicule sur la feuille.",
    seat_out_of_range: "Cette voiture n'a pas autant de places.",
    unpaid_seats: "Des places ne sont pas encaissées.",
    unmarked_seats: "Choisissez Interac pour chaque place non payée.",
    cash_not_allowed: "Le comptant n'est plus accepté (permis de la Ville) — utilisez Interac.",
    use_refund: "Payé par carte ou crédit — passez par un remboursement.",
    payout_sent: "Le chauffeur a déjà été payé pour ce départ — plus de changement possible.",
    target_not_on_line: "Cette voiture n'est plus sur la ligne.",
    released: "Cette place a été libérée.",
    forbidden: "Ce compte ne peut pas écrire cette feuille.",
    not_a_list_writer: "Ce compte ne peut pas écrire cette feuille.",
  } as Record<string, string>)[e ?? ""] ?? (e ?? "erreur");
}
