// loadq-receipt-card — the receipt as an image, for MMS (Thomas, 2026-12-03: "make the receipts
// mms with image card").
//   GET ?seat=<seat uuid>     -> trip receipt (the customer's seats on that car)
//   GET ?ledger=<ledger uuid> -> credit receipt or refund receipt
// The uuid is the unguessable key (same model as loadq-seat-interac). Deployed verify_jwt = false
// because Twilio fetches the image without a JWT. Data: loadq_receipt_card_data (service role).
// Same look as the Interac card: dark, the LOADQ logo at the Wordmark proportions, bilingual.
// No "→" glyph in text (it hung the renderer on 11-29); the arrow is drawn as SVG.
import React from "https://esm.sh/react@18.2.0";
import { ImageResponse } from "https://deno.land/x/og_edge@0.0.6/mod.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ORANGE = "#FF8A1A", BG = "#15171C", CARD = "#1F2229", LINE = "#2C303A", MUTED = "#9AA1AD", SOFT = "#C9CED6";
const GREEN = "#2FBF71", BLUE = "#4C82F0", AMBER = "#F2A541";

const COLOR_FR: Record<string, string> = { gray: "grise", grey: "grise", black: "noire", white: "blanche", silver: "argent", blue: "bleue",
  red: "rouge", green: "verte", beige: "beige", brown: "brune", gold: "dorée", orange: "orange", yellow: "jaune", burgundy: "bordeaux", navy: "bleu marine" };
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const PAY_FR: Record<string, string> = { cash: "comptant", interac: "Interac", card: "carte", credit: "crédit" };
const PAY_EN: Record<string, string> = { cash: "cash", interac: "Interac", card: "card", credit: "credit" };

const fr$ = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const en$ = (c: number) => "$" + (c / 100).toFixed(2);
const cap = (s?: string | null) => (s ?? "").trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
// "2015 DODGE Grand Caravan" -> "Dodge Grand Caravan"
const carName = (c?: string | null) => cap((c ?? "").replace(/^\d{4}\s+/, ""));
const nameCase = (n?: string | null) => (n ?? "").trim().split(/\s+/).map((w) => (w === w.toUpperCase() && /[A-Z]{2,}/.test(w)) ? cap(w) : w).join(" ");

function parts(iso: string) {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).reduce((a: Record<string, string>, p) => (a[p.type] = p.value, a), {});
  const day = Number(f.day), month = Number(f.month);
  const en = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
  return { fr: `${day === 1 ? "1er" : day} ${MONTHS[month - 1]} ${f.year} · ${f.hour} h ${f.minute}`, en };
}

let fonts: any[] | null = null;
async function loadFonts() {
  if (fonts) return fonts;
  const get = (w: number) => fetch(`https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-${w}-normal.woff`).then((r) => r.arrayBuffer());
  const [a, b, c] = await Promise.all([get(500), get(700), get(900)]);
  fonts = [{ name: "Inter", data: a, weight: 500, style: "normal" }, { name: "Inter", data: b, weight: 700, style: "normal" },
           { name: "Inter", data: c, weight: 900, style: "normal" }];
  return fonts;
}

const Arrow = ({ size = 30, color = ORANGE }: { size?: number; color?: string }) => (
  <svg width={size} height={size * 0.64} viewBox="0 0 22 14" style={{ margin: `0 ${size * 0.4}px` }}>
    <path d="M1 7h18M13 1l6 6-6 6" stroke={color} strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
// Parcel receipt (2026-12-13, MacBook design, approved by Thomas): « Reçu de colis », each party's phone under the
// name, a « Remise » row when handed over elsewhere, « Suivez vos colis ».
// 2026-12-17: estimated delivery of a parcel (computed by loadq-passenger-receipt)
const etaFr = (iso: string) => "vers " + new Date(iso).toLocaleString("fr-CA", { timeZone: "America/Toronto", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/(\d{1,2}):(\d{2})/, "$1 h $2");
const etaEn = (iso: string) => "around " + new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const tel = (p?: string | null) => { const d = String(p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
const Row = ({ fr, en, v, big, sub }: { fr: string; en: string; v: string; big?: boolean; sub?: string | null }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `2px solid ${LINE}` }}>
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", fontSize: 26, fontWeight: 700, color: SOFT }}>{fr}</div>
      <div style={{ display: "flex", fontSize: 20, color: MUTED, marginTop: 2 }}>{en}</div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
      <div style={{ display: "flex", fontSize: big ? 34 : 28, fontWeight: big ? 900 : 700, color: "#fff", maxWidth: 600, textAlign: "right", justifyContent: "flex-end" }}>{v}</div>
      {sub ? <div style={{ display: "flex", fontSize: 22, color: MUTED, marginTop: 2 }}>{sub}</div> : null}
    </div>
  </div>
);

function Card({ d }: { d: any }) {
  const kind: "trip" | "credit" | "refund" = d.kind;
  const accent = kind === "credit" ? BLUE : kind === "refund" ? AMBER : GREEN;
  const title = kind === "credit" ? ["Reçu de crédit", "Credit receipt"] : kind === "refund" ? ["Reçu de remboursement", "Refund receipt"] : d.kind_seat === "parcel" ? ["Reçu de colis", "Parcel receipt"] : ["Reçu de voyage", "Trip receipt"];
  const amountLabel = kind === "credit" ? ["Montant crédité", "Amount credited"] : kind === "refund" ? ["Montant remboursé", "Amount refunded"] : ["Total payé", "Total paid"];
  const dest = DEST[d.destination] ?? cap(d.destination);
  const seats: number[] = d.seat_nos ?? [];
  const tripAt = parts(d.trip_at);
  const car = [carName(d.car), COLOR_FR[(d.color ?? "").toLowerCase()]].filter(Boolean).join(" ");
  const methods: string[] = (d.methods ?? [d.method]).filter(Boolean);
  const payFr = kind === "refund" ? (d.method === "cash" ? "comptant" : "virement Interac") : methods.map((m) => PAY_FR[m] ?? m).join(" + ");
  const payEn = kind === "refund" ? (d.method === "cash" ? "cash" : "Interac e-Transfer") : methods.map((m) => PAY_EN[m] ?? m).join(" + ");
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 1080, height: d.kind_seat === "parcel" ? (d.eta ? 1770 : 1680) : 1500, backgroundColor: BG, fontFamily: "Inter", padding: "64px 64px 0" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 58, fontWeight: 700, color: "#fff", letterSpacing: 0.5 }}>LOAD<span style={{ color: ORANGE }}>Q</span></div>
          <div style={{ display: "flex", width: 58 * 0.52, height: 58 * 0.82, marginLeft: 58 * 0.3, backgroundColor: ORANGE,
            borderTopLeftRadius: 58 * 0.11, borderBottomLeftRadius: 58 * 0.11 }} />
        </div>
        <div style={{ display: "flex", fontSize: 24, fontWeight: 700, color: accent, border: `3px solid ${accent}`, borderRadius: 40, padding: "8px 22px" }}>
          {kind === "trip" ? "PAYÉ · PAID" : kind === "credit" ? "CRÉDIT · CREDIT" : "REMBOURSÉ · REFUNDED"}</div>
      </div>
      <div style={{ display: "flex", fontSize: kind === "trip" ? 58 : 64, fontWeight: 900, color: "#fff", marginTop: kind === "trip" ? 34 : 54 }}>{title[0]}</div>
      <div style={{ display: "flex", fontSize: 32, color: MUTED, marginTop: 4 }}>{title[1]}</div>

      <div style={{ display: "flex", flexDirection: "column", marginTop: kind === "trip" ? 30 : 40, backgroundColor: CARD, border: `2px solid ${LINE}`, borderRadius: 22, padding: "26px 30px" }}>
        <div style={{ display: "flex", alignItems: "center", fontSize: 36, fontWeight: 900, color: "#fff" }}>
          {d.zone_name}{d.city ? <span style={{ color: MUTED, fontWeight: 500, fontSize: 28, marginLeft: 10 }}>({d.city})</span> : null}<Arrow size={34} />{dest}</div>
        <div style={{ display: "flex", fontSize: 26, color: SOFT, marginTop: 10 }}>{tripAt.fr}</div>
        <div style={{ display: "flex", fontSize: 22, color: MUTED, marginTop: 2 }}>{tripAt.en}</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", marginTop: 24 }}>
        {d.name ? <Row fr={d.kind_seat === "parcel" ? "Expéditeur" : "Passager"} en={d.kind_seat === "parcel" ? "Sender" : "Passenger"} v={nameCase(d.name)} sub={d.kind_seat === "parcel" ? tel(d.sender_phone) : null} /> : null}
        {d.kind_seat === "parcel" && d.recipient ? <Row fr="Destinataire" en="Recipient" v={nameCase(d.recipient)} sub={tel(d.recipient_phone)} /> : null}
        {/* 2026-12-17 (Thomas): a parcel receipt states where it left from and where it is delivered */}
        {d.kind_seat === "parcel" ? <Row fr="Départ" en="From" v={`${d.zone_name ?? ""}${d.city ? `, ${d.city}` : ""}`} /> : null}
        {d.kind_seat === "parcel" ? <Row fr="Livraison" en="Delivery" v={d.dropoff ?? dest} /> : null}
        {d.kind_seat === "parcel" && d.eta ? <Row fr="Livraison estimée" en="Estimated delivery" v={etaFr(d.eta)} sub={etaEn(d.eta)} /> : null}
        {seats.length && d.kind_seat !== "parcel" ? <Row fr={seats.length > 1 ? "Places" : "Place"} en={seats.length > 1 ? "Seats" : "Seat"} v={seats.join(", ")} /> : null}
        {d.driver ? <Row fr="Chauffeur" en="Driver" v={nameCase(d.driver)} /> : null}
        {car || d.plate ? <Row fr="Véhicule" en="Vehicle" v={[car, d.plate].filter(Boolean).join(" · ")} /> : null}
        {payFr ? <Row fr={kind === "refund" ? "Remboursé par" : "Paiement"} en={kind === "refund" ? "Refunded by" : "Payment"} v={payFr === payEn ? payFr : `${payFr} / ${payEn}`} /> : null}
        <Row fr="Réservation" en="Booking" v={d.reference} />
        {d.receipt_ref ? <Row fr="N° du reçu" en="Receipt no." v={d.receipt_ref} /> : null}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: kind === "trip" ? 24 : 30, backgroundColor: accent, borderRadius: 20, padding: "22px 30px" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 900, color: BG }}>{amountLabel[0]}</div>
          <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: BG, opacity: 0.75 }}>{amountLabel[1]}</div>
        </div>
        <div style={{ display: "flex", fontSize: 60, fontWeight: 900, color: BG }}>{fr$(d.amount_cents ?? 0)}</div>
      </div>
      {kind === "credit" ? (
        <div style={{ display: "flex", flexDirection: "column", marginTop: 18 }}>
          <div style={{ display: "flex", fontSize: 24, color: SOFT }}>Paiera automatiquement votre prochaine place réservée avec ce numéro.</div>
          <div style={{ display: "flex", fontSize: 21, color: MUTED, marginTop: 2 }}>Will automatically pay your next seat booked with this number.</div>
        </div>) : null}

      {kind === "trip" ? (
        // 2026-12-05 (Thomas): bold "download the app" + both store badges + points. The image can't be
        // tapped; the link in the text and the page it opens carry the tappable badges.
        <div style={{ display: "flex", flexDirection: "column", marginTop: 28, border: `3px solid ${ORANGE}`, borderRadius: 20, padding: "22px 26px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", fontSize: 34, fontWeight: 900, color: "#fff" }}>TÉLÉCHARGEZ L&apos;APP LOADQ</div>
              <div style={{ display: "flex", fontSize: 22, color: MUTED, marginTop: 2 }}>DOWNLOAD THE LOADQ APP</div>
            </div>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 900, color: ORANGE }}>+3 000 pts</div>
          </div>
          <div style={{ display: "flex", fontSize: 22, color: SOFT, marginTop: 6 }}>{d.kind_seat === "parcel" ? "Suivez vos colis · Track your parcels" : "Promotions, offres et points · Deals, offers and points"}</div>
          <div style={{ display: "flex", gap: 18, marginTop: 18 }}>
            <img src="https://loadq.ca/assets/badge-app-store.png?v=2" height={62} style={{ height: 62 }} />
            <img src="https://loadq.ca/assets/badge-google-play.png?v=2" height={62} style={{ height: 62 }} />
          </div>
        </div>) : null}

      <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", marginBottom: 44 }}>
        {/* "Émis le …" removed (2026-12-05, Thomas): the trip date is already in the box above. */}
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 23, color: "#7D8490" }}>
          <span>Concord Express Co Inc.</span><span>support@loadq.ca</span>
        </div>
      </div>
    </div>
  );
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return new Response("method", { status: 405 });
  try {
    const u = new URL(req.url);
    const seat = u.searchParams.get("seat"), ledger = u.searchParams.get("ledger");
    const uuid = /^[0-9a-f-]{36}$/i;
    if (!(seat && uuid.test(seat)) && !(ledger && uuid.test(ledger))) return new Response("not found", { status: 404 });
    const r = await fetch(`${URL_}/rest/v1/rpc/loadq_receipt_card_data`, { method: "POST",
      headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" },
      body: JSON.stringify(ledger ? { p_ledger: ledger } : { p_seat: seat }) });
    const d = r.ok ? await r.json() : null;
    if (!d) return new Response("not found", { status: 404 });
    return new ImageResponse(<Card d={d} />, { width: 1080, height: d.kind_seat === "parcel" ? (d.eta ? 1770 : 1680) : 1500, fonts: await loadFonts(),
      headers: { "Cache-Control": "public, max-age=300" } });
  } catch (e) {
    return new Response("error", { status: 500 });
  }
});
