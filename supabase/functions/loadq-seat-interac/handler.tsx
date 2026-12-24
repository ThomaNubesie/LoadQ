// loadq-seat-interac — the passenger's "Payez votre place" Interac card (2026-11-29, wording
// approved by Thomas).
//
//   GET  ?id=<seat uuid>      -> the card as a PNG (the seat id is the unguessable key; Twilio
//                                fetches the image from here)
//   POST { seat_id }          -> texts the card + the approved text to the seat's passenger.
//                                Caller must be a signed-in list writer (checked with their JWT).
//
// Deployed verify_jwt = false (Twilio's image fetch carries no JWT); the POST checks the writer
// itself. When the transfer with the seat's reference lands, loadq-interac-inbound marks the
// seat paid (loadq_seat_match_interac) and it turns green on the tablet.
// The Interac address comes from the KOLIS_INTERAC_ADDRESS secret (same as loadq-scheduled).
import React from "https://esm.sh/react@18.2.0";
import { ImageResponse } from "https://deno.land/x/og_edge@0.0.6/mod.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
// 2026-12-24 (Thomas): the central account is set on the tablet (admin.loadq.ca/settings → loadq_settings
// interac_central_to); the KOLIS_INTERAC_ADDRESS secret is only the fallback when that is empty. Read on every request.
const INTERAC_FALLBACK = Deno.env.get("KOLIS_INTERAC_ADDRESS") ?? "";
let INTERAC_TO = INTERAC_FALLBACK;
async function loadCentral() {
  const v = ((await setting("interac_central_to")) ?? "").trim();
  INTERAC_TO = !v ? INTERAC_FALLBACK : (v.includes("@") ? v : fmtPh(v));
}
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const ORANGE = "#FF8A1A", BG = "#15171C", CARD = "#1F2229", LINE = "#2C303A", MUTED = "#9AA1AD", SOFT = "#C9CED6";
const COLOR_FR: Record<string, string> = { gray: "grise", grey: "grise", black: "noire", white: "blanche", silver: "argent", blue: "bleue",
  red: "rouge", green: "verte", beige: "beige", brown: "brune", gold: "dorée", orange: "orange", yellow: "jaune", burgundy: "bordeaux" };
const first = (n?: string | null) => { const f = (n ?? "").trim().split(/\s+/)[0] ?? ""; return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : ""; };
const cap = (s?: string | null) => (s ?? "").trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const fr$ = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const en$ = (c: number) => "$" + (c / 100).toFixed(2);

type Seat = { seat_id: string; seat_no: number; seat_nos?: number[]; status: string; reference: string; fare_cents: number; passenger: string | null;
  phone: string | null; driver: string | null; driver_phone?: string | null; pay_intent?: string | null; make: string | null; model: string | null; color: string | null; plate: string | null;
  origin: string; destination: string;
  // 2026-12-05: for the time being the passenger pays the DRIVER (their preference: email, phone or both)
  tax_cents?: number | null; surcharge_cents?: number | null; tax_label_fr?: string | null; tax_label_en?: string | null;   // breakdown (2026-12-24, origin rate)
  pay_to_driver?: boolean; pay_to?: { pref: string | null; email: string | null; phone: string | null } | null;
  // parcels (2026-12-10): recipient + who pays
  kind?: string | null; recipient_name?: string | null; recipient_phone?: string | null; parcel_payer?: "sender" | "recipient" | "split" | null };
// 2026-12-24 (Thomas: "in the text a break down should be shown"): rate + HST 13 % (+ accessibility surcharge).
const bdFr = (s: Seat) => { const tx = s.tax_cents ?? 0, su = s.surcharge_cents ?? 0; if (!tx && !su) return "";
  return ` (tarif ${fr$(s.fare_cents - tx - su)}${tx ? ` + ${s.tax_label_fr || "TVH 13 %"} ${fr$(tx)}` : ""}${su ? ` + supplément d'accessibilité ${fr$(su)}` : ""})`; };
const bdEn = (s: Seat) => { const tx = s.tax_cents ?? 0, su = s.surcharge_cents ?? 0; if (!tx && !su) return "";
  return ` (rate ${en$(s.fare_cents - tx - su)}${tx ? ` + ${s.tax_label_en || "HST 13%"} ${en$(tx)}` : ""}${su ? ` + accessibility surcharge ${en$(su)}` : ""})`; };
const fmtPh = (p?: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : (p ?? ""); };
// where to send: the driver's address(es), or LoadQ's
const dests = (s: Seat): string[] => s.pay_to_driver ? [s.pay_to?.email, s.pay_to?.phone ? fmtPh(s.pay_to.phone) : null].filter(Boolean) as string[] : [INTERAC_TO];
const destFr = (s: Seat) => dests(s).join(" ou au ").replace(/ ou au (?=[^@]*@)/, " ou à ");
const destEn = (s: Seat) => dests(s).join(" or ");

async function seat(id: string): Promise<Seat | null> {
  const r = await fetch(`${URL_}/rest/v1/rpc/loadq_seat_card`, { method: "POST",
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_seat: id }) });
  return r.ok ? await r.json() : null;
}
const carFr = (s: Seat) => [cap(s.make), cap(s.model), COLOR_FR[(s.color ?? "").toLowerCase()] ?? (s.color ?? "").toLowerCase()].filter(Boolean).join(" ");
// "Place 2" or, for a group, "Places 1, 2, 3" (seat_nos = the group's seats still owing).
const nos = (s: Seat) => (s.seat_nos && s.seat_nos.length ? s.seat_nos : [s.seat_no]);
const many = (s: Seat) => nos(s).length > 1;
const placeFr = (s: Seat) => (many(s) ? `Places ${nos(s).join(", ")}` : `Place ${s.seat_no}`);
const placeEn = (s: Seat) => (many(s) ? `Seats ${nos(s).join(", ")}` : `Seat ${s.seat_no}`);
const carEn = (s: Seat) => [(s.color ?? "").toLowerCase(), cap(s.make), cap(s.model)].filter(Boolean).join(" ");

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
const Step = ({ n, fr, en, children }: { n: number; fr: string; en: string; children?: any }) => (
  <div style={{ display: "flex", marginBottom: 26 }}>
    <div style={{ display: "flex", width: 58, height: 58, borderRadius: 29, backgroundColor: ORANGE, color: BG, fontSize: 30, fontWeight: 900,
      alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{n}</div>
    <div style={{ display: "flex", flexDirection: "column", marginLeft: 22, flex: 1 }}>
      <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: "#fff" }}>{fr}</div>
      <div style={{ display: "flex", fontSize: 23, color: MUTED, marginTop: 4 }}>{en}</div>
      {children}
    </div>
  </div>
);
const Chip = ({ t, big }: { t: string; big?: boolean }) => (
  <div style={{ display: "flex", marginTop: 12, alignSelf: "flex-start", backgroundColor: "#fff", color: BG, borderRadius: 12,
    padding: big ? "8px 20px" : "10px 18px", fontSize: big ? 40 : 30, fontWeight: big ? 900 : 700, letterSpacing: big ? 1 : 0 }}>{t}</div>
);

function Card({ s }: { s: Seat }) {
  const name = first(s.passenger);
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 1080, height: 1500, backgroundColor: BG, fontFamily: "Inter", padding: "64px 64px 0" }}>
      {/* The LOADQ logo, at the app Wordmark's proportions: mark 0.82×size tall, 0.52×size wide,
          gap 0.3×size, left corners rounded 0.11×size, centred on the letters, weight 700. */}
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ display: "flex", fontSize: 58, fontWeight: 700, color: "#fff", letterSpacing: 0.5 }}>LOAD<span style={{ color: ORANGE }}>Q</span></div>
        <div style={{ display: "flex", width: 58 * 0.52, height: 58 * 0.82, marginLeft: 58 * 0.3, backgroundColor: ORANGE,
          borderTopLeftRadius: 58 * 0.11, borderBottomLeftRadius: 58 * 0.11 }} />
      </div>
      <div style={{ display: "flex", marginTop: 46, fontSize: 36, fontWeight: 700, color: ORANGE }}>
        {name ? `Bonjour ${name} !` : "Bonjour !"}<span style={{ color: MUTED, fontWeight: 500, fontSize: 30, marginLeft: 12 }}>{name ? `· Hi ${name}!` : "· Hi!"}</span>
      </div>
      <div style={{ display: "flex", fontSize: 62, fontWeight: 900, color: "#fff", marginTop: 10 }}>{many(s) ? `Payez vos ${nos(s).length} places` : "Payez votre place"}</div>
      <div style={{ display: "flex", fontSize: 32, color: MUTED, marginTop: 6 }}>{many(s) ? `Pay for your ${nos(s).length} seats` : "Pay for your seat"}</div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 32, backgroundColor: CARD, border: `2px solid ${LINE}`, borderRadius: 22, padding: "24px 28px" }}>
        <div style={{ display: "flex", alignItems: "center", fontSize: 38, fontWeight: 900, color: "#fff" }}>{s.origin}<Arrow size={34} />{s.destination}</div>
        <div style={{ display: "flex", fontSize: 25, color: SOFT, marginTop: 10 }}>{`${placeFr(s)} · ${carFr(s)}${s.plate ? ` · ${s.plate}` : ""}${s.driver ? ` · chauffeur : ${first(s.driver)}` : ""}`}</div>
        <div style={{ display: "flex", fontSize: 25, color: SOFT, marginTop: 4 }}>{`${placeEn(s)} · ${carEn(s)}${s.plate ? ` · ${s.plate}` : ""}${s.driver ? ` · driver: ${first(s.driver)}` : ""}`}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 38 }}>
        <Step n={1} fr="Ouvrez votre app bancaire › Virement Interac" en="Open your banking app › Interac e-Transfer" />
        <Step n={2} fr={s.pay_to_driver ? `Envoyez ${fr$(s.fare_cents)} à votre chauffeur ${first(s.driver)}` : `Envoyez ${fr$(s.fare_cents)} à`}
              en={s.pay_to_driver ? `Send ${en$(s.fare_cents)} to your driver ${first(s.driver)}` : `Send ${en$(s.fare_cents)} to`}>
          {dests(s).map((d) => <Chip key={d} t={d} />)}</Step>
        <Step n={3} fr={s.pay_to_driver ? "Si possible, écrivez votre référence dans le message" : "Dans le message, écrivez votre référence"}
              en={s.pay_to_driver ? "If you can, write your reference in the message" : "In the message, write your reference"}><Chip t={s.reference} big /></Step>
        <Step n={4} fr={s.pay_to_driver ? (many(s) ? "C'est tout : vos places sont confirmées dès que votre chauffeur confirme la réception." : "C'est tout : votre place est confirmée dès que votre chauffeur confirme la réception.")
                         : (many(s) ? "C'est tout : vos places sont confirmées dès que le virement arrive." : "C'est tout : votre place est confirmée dès que le virement arrive.")}
              en={s.pay_to_driver ? (many(s) ? "That's it: your seats are confirmed as soon as your driver confirms receipt." : "That's it: your seat is confirmed as soon as your driver confirms receipt.")
                         : (many(s) ? "That's it: your seats are confirmed as soon as the transfer arrives." : "That's it: your seat is confirmed as soon as the transfer arrives.")} />
      </div>
      <div style={{ display: "flex", marginTop: "auto", marginBottom: 44, justifyContent: "space-between", fontSize: 23, color: "#7D8490" }}>
        <span>Moving Canada one minivan at a time</span><span>support@loadq.ca</span>
      </div>
    </div>
  );
}

// Cash passenger (2026-12-14, wording approved by Thomas): the amount, to pay in cash to the driver. Since 2026-12-18 this text
// IS the receipt (« Ce message est votre reçu », approved): no receipt is sent when the seat is marked paid.
function textCash(s: Seat) {
  const name = first(s.passenger), drv = first(s.driver), n = nos(s).length;
  const car = `${carFr(s)}${s.plate ? ` (${s.plate})` : ""}${drv ? ` de ${drv}` : ""}`;
  const carE = `${drv ? drv + "'s " : "the "}${carEn(s)}${s.plate ? ` (${s.plate})` : ""}`;
  const fr = `Bonjour${name ? " " + name : ""}, ici LoadQ. ` +
    (many(s) ? `Vos ${n} places (n° ${nos(s).join(", ")}) dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)} au total${bdFr(s)}, `
             : `Votre place n° ${s.seat_no} dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)}${bdFr(s)}, `) +
    `à payer comptant à votre chauffeur${drv ? " " + drv : ""}. Réf. ${s.reference}. Ce message est votre reçu.`;
  const en = `Hi${name ? " " + name : ""}, this is LoadQ. ` +
    (many(s) ? `Your ${n} seats (${nos(s).join(", ")}) in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)} in total${bdEn(s)}, `
             : `Seat ${s.seat_no} in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)}${bdEn(s)}, `) +
    `to pay in cash to your driver${drv ? " " + drv : ""}. Ref. ${s.reference}. This message is your receipt.`;
  return `${fr}\n\n${en}`;
}

function textFor(s: Seat) {
  if (s.pay_to_driver) return textDriver(s);
  const name = first(s.passenger);
  const drv = first(s.driver);
  const car = `${carFr(s)}${s.plate ? ` (${s.plate})` : ""}${drv ? ` de ${drv}` : ""}`;
  const carE = `${drv ? drv + "'s " : "the "}${carEn(s)}${s.plate ? ` (${s.plate})` : ""}`;
  const n = nos(s).length;
  const fr = many(s)
    ? `Bonjour${name ? " " + name : ""}, ici LoadQ. Vos ${n} places (n° ${nos(s).join(", ")}) dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)} au total${bdFr(s)}. ` +
      `Pour les payer, envoyez un virement Interac de ${fr$(s.fare_cents)} à ${INTERAC_TO} avec la référence ${s.reference} dans le message. ` +
      `Vos places sont confirmées dès que le virement arrive.`
    : `Bonjour${name ? " " + name : ""}, ici LoadQ. Votre place n° ${s.seat_no} dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)}${bdFr(s)}. ` +
      `Pour la payer, envoyez un virement Interac de ${fr$(s.fare_cents)} à ${INTERAC_TO} avec la référence ${s.reference} dans le message. ` +
      `Votre place est confirmée dès que le virement arrive.`;
  const en = many(s)
    ? `Hi${name ? " " + name : ""}, this is LoadQ. Your ${n} seats (${nos(s).join(", ")}) in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)} in total${bdEn(s)}. ` +
      `To pay, send an Interac e-Transfer of ${en$(s.fare_cents)} to ${INTERAC_TO} with the reference ${s.reference} in the message. ` +
      `Your seats are confirmed as soon as the transfer arrives.`
    : `Hi${name ? " " + name : ""}, this is LoadQ. Seat ${s.seat_no} in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)}${bdEn(s)}. ` +
      `To pay, send an Interac e-Transfer of ${en$(s.fare_cents)} to ${INTERAC_TO} with the reference ${s.reference} in the message. ` +
      `Your seat is confirmed as soon as the transfer arrives.`;
  return `${fr}\n\n${en}`;
}

// Paid to the driver (2026-12-05): same message, the recipient is the driver.
function textDriver(s: Seat) {
  const name = first(s.passenger), drv = first(s.driver), n = nos(s).length;
  const car = `${carFr(s)}${s.plate ? ` (${s.plate})` : ""}${drv ? ` de ${drv}` : ""}`;
  const carE = `${drv ? drv + "'s " : "the "}${carEn(s)}${s.plate ? ` (${s.plate})` : ""}`;
  const fr = (many(s)
      ? `Bonjour${name ? " " + name : ""}, ici LoadQ. Vos ${n} places (n° ${nos(s).join(", ")}) dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)} au total${bdFr(s)}. Pour les payer, `
      : `Bonjour${name ? " " + name : ""}, ici LoadQ. Votre place n° ${s.seat_no} dans la ${car}, ${s.origin} → ${s.destination} : ${fr$(s.fare_cents)}${bdFr(s)}. Pour la payer, `) +
    `envoyez un virement Interac de ${fr$(s.fare_cents)} directement à votre chauffeur${drv ? " " + drv : ""}, à ${destFr(s)}. Si possible, écrivez ${s.reference} dans le message. ` +
    (many(s) ? "Vos places sont confirmées dès que votre chauffeur confirme la réception." : "Votre place est confirmée dès que votre chauffeur confirme la réception.");
  const en = (many(s)
      ? `Hi${name ? " " + name : ""}, this is LoadQ. Your ${n} seats (${nos(s).join(", ")}) in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)} in total${bdEn(s)}. To pay, `
      : `Hi${name ? " " + name : ""}, this is LoadQ. Seat ${s.seat_no} in ${carE}, ${s.origin} → ${s.destination}: ${en$(s.fare_cents)}${bdEn(s)}. To pay, `) +
    `send an Interac e-Transfer of ${en$(s.fare_cents)} directly to your driver${drv ? " " + drv : ""}, to ${destEn(s)}. If you can, write ${s.reference} in the message. ` +
    (many(s) ? "Your seats are confirmed as soon as your driver confirms receipt." : "Your seat is confirmed as soon as your driver confirms receipt.");
  return `${fr}\n\n${en}`;
}

// Parcel paid by the recipient, or split (2026-12-10: "send it to both"). One text per person, each with his role and
// his amount (split = half each, rounded up). Same pay-to as the seat (driver mode or LoadQ).
const half = (c: number) => Math.ceil(c / 2);
// parcels (2026-12-24): « 34,32 $, dont TVH 13 % 3,90 $ et supplément d'accessibilité 0,42 $ »
const inFr = (s: Seat) => { const tx = s.tax_cents ?? 0, su = s.surcharge_cents ?? 0; if (!tx && !su) return "";
  return `, dont ${[tx ? `${s.tax_label_fr || "TVH 13 %"} ${fr$(tx)}` : "", su ? `supplément d'accessibilité ${fr$(su)}` : ""].filter(Boolean).join(" et ")}`; };
const inEn = (s: Seat) => { const tx = s.tax_cents ?? 0, su = s.surcharge_cents ?? 0; if (!tx && !su) return "";
  return `, incl. ${[tx ? `${s.tax_label_en || "HST 13%"} ${en$(tx)}` : "", su ? `accessibility surcharge ${en$(su)}` : ""].filter(Boolean).join(" and ")}`; };
function textParcel(s: Seat, who: "sender" | "recipient") {
  const drv = first(s.driver), sender = first(s.passenger), recip = first(s.recipient_name);
  const name = who === "sender" ? sender : recip;
  // 2026-12-12 (Thomas, wording approved): the driver's full name and phone go to both sender and recipient.
  const car = `${carFr(s)}${s.plate ? ` (${s.plate})` : ""}`;
  const carE = `the ${carEn(s)}${s.plate ? ` (${s.plate})` : ""}`;
  const dPh = (s.driver_phone ?? "").replace(/\D/g, "").slice(-10);
  const dPhone = dPh.length === 10 ? `${dPh.slice(0, 3)}-${dPh.slice(3, 6)}-${dPh.slice(6)}` : "";
  const fullDrv = (s.driver ?? "").trim().split(/\s+/).map((w) => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w).join(" ");
  const drvFr = fullDrv ? `Chauffeur : ${fullDrv}${dPhone ? ", " + dPhone : ""}. ` : "";
  const drvEn = fullDrv ? `Driver: ${fullDrv}${dPhone ? ", " + dPhone : ""}. ` : "";
  const split = s.parcel_payer === "split";
  const amt = split ? half(s.fare_cents) : s.fare_cents;
  // who pays: split = both (half each); otherwise the one named in parcel_payer (sender-pays added 2026-12-12)
  const payer = s.parcel_payer === "sender" ? "sender" : "recipient";
  const pays = split || who === payer;
  // Cash parcel (2026-12-12, wording approved): same text, « à payer comptant au chauffeur », no Interac instructions.
  const cash = s.pay_intent === "cash";
  const other = who === "sender" ? (recip || null) : (sender || null);
  const toFr = s.pay_to_driver ? `directement à votre chauffeur${drv ? " " + drv : ""}, à ${destFr(s)}` : `à ${INTERAC_TO}`;
  const toEn = s.pay_to_driver ? `directly to your driver${drv ? " " + drv : ""}, to ${destEn(s)}` : `to ${INTERAC_TO}`;
  const fr = `Bonjour${name ? " " + name : ""}, ici LoadQ. ` +
    (who === "recipient" ? `${sender || "Quelqu'un"} vous envoie un colis` : `Votre colis pour ${recip || "le destinataire"} est`) +
    ` dans la ${car}, ${s.origin} → ${s.destination}. ` + drvFr +
    (split ? `Le transport (${fr$(s.fare_cents)}${inFr(s)}) est partagé : votre part est de ${fr$(amt)}${cash ? ", à payer comptant au chauffeur" : ""}. `
           : pays ? `Le transport (${fr$(amt)}${split ? "" : inFr(s)}) est à votre charge${cash ? ", à payer comptant au chauffeur" : ""}. `
           : `Le transport (${fr$(s.fare_cents)}${inFr(s)}) est payé par ${other || (who === "sender" ? "le destinataire" : "l'expéditeur")}${who === "sender" && !cash ? " ; nous lui avons envoyé les instructions" : ""}. `) +
    (pays && !cash ? `Pour payer, envoyez un virement Interac de ${fr$(amt)} ${toFr}. Si possible, écrivez ${s.reference} dans le message.` : "");
  const en = `Hi${name ? " " + name : ""}, this is LoadQ. ` +
    (who === "recipient" ? `${sender || "Someone"} is sending you a parcel` : `Your parcel for ${recip || "the recipient"} is`) +
    ` in ${carE}, ${s.origin} → ${s.destination}. ` + drvEn +
    (split ? `The delivery (${en$(s.fare_cents)}${inEn(s)}) is split: your share is ${en$(amt)}${cash ? ", in cash to the driver" : ""}. `
           : pays ? `The delivery (${en$(amt)}${split ? "" : inEn(s)}) is yours to pay${cash ? ", in cash to the driver" : ""}. `
           : `The delivery (${en$(s.fare_cents)}${inEn(s)}) is paid by ${other || (who === "sender" ? "the recipient" : "the sender")}${who === "sender" && !cash ? "; we sent them the instructions" : ""}. `) +
    (pays && !cash ? `To pay, send an Interac e-Transfer of ${en$(amt)} ${toEn}. If you can, write ${s.reference} in the message.` : "");
  return `${fr}\n\n${en}`;
}

async function setting(key: string): Promise<string | null> {
  const r = await fetch(`${URL_}/rest/v1/loadq_settings?key=eq.${key}&select=value`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` } });
  const j = r.ok ? await r.json().catch(() => []) : [];
  return j?.[0]?.value ?? null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    await loadCentral();
    if (!INTERAC_TO) return json({ ok: false, error: "interac_address_not_configured" }, 500);
    if (req.method === "GET") {
      const id = new URL(req.url).searchParams.get("id") ?? "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("not found", { status: 404 });
      const s = await seat(id);
      if (!s || !s.seat_id) return new Response("not found", { status: 404 });
      return new ImageResponse(<Card s={s} />, { width: 1080, height: 1500, fonts: await loadFonts(),
        headers: { "Cache-Control": "public, max-age=300" } });
    }
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);

    // the caller must be a list writer
    const auth = req.headers.get("Authorization") || "";
    const me = await fetch(`${URL_}/rest/v1/rpc/loadq_list_writer_me`, { method: "POST",
      headers: { apikey: ANON, Authorization: auth, "Content-Type": "application/json" }, body: "{}" });
    const mj = me.ok ? await me.json() : null;
    if (!mj?.can_write) return json({ ok: false, error: "not_a_list_writer" }, 403);

    const b = await req.json().catch(() => ({}));
    const s = await seat(String(b.seat_id ?? ""));
    if (!s || !s.seat_id) return json({ ok: false, error: "not_found" }, 404);
    if (s.status !== "awaiting") return json({ ok: false, error: "not_awaiting", status: s.status }, 400);
    const cashParcel = s.kind === "parcel" && s.pay_intent === "cash";
    const cashPassenger = s.kind !== "parcel" && s.pay_intent === "cash";
    if (s.pay_to_driver && !cashParcel && !cashPassenger && dests(s).length === 0) return json({ ok: false, error: "driver_no_interac" }, 400);
    const digits = (s.phone ?? "").replace(/\D/g, "").slice(-10);
    if (digits.length !== 10) return json({ ok: false, error: "no_phone" }, 400);

    // Who gets a text. A parcel paid by the recipient, or split, goes to BOTH — once Thomas has approved the wording
    // (loadq_settings.parcel_interac_both). « preview » returns the texts without sending anything.
    const rdigits = (s.recipient_phone ?? "").replace(/\D/g, "").slice(-10);
    // 2026-12-12: the sender-pays parcel also texts the recipient (driver's name, phone, car) — no payment for him
    const both = s.kind === "parcel" && (s.parcel_payer === "recipient" || s.parcel_payer === "split" || s.parcel_payer === "sender") && rdigits.length === 10
      && rdigits !== digits && (b.preview === true || (await setting("parcel_interac_both")) === "true");
    const targets: { digits: string; body: string; card: boolean }[] = cashPassenger
      ? [{ digits, body: textCash(s), card: false }]
      : cashParcel
      ? [{ digits, body: textParcel(s, "sender"), card: false },
         ...(rdigits.length === 10 && rdigits !== digits ? [{ digits: rdigits, body: textParcel(s, "recipient"), card: false }] : [])]
      : both
      ? [{ digits, body: textParcel(s, "sender"), card: s.parcel_payer === "sender" },
         { digits: rdigits, body: textParcel(s, "recipient"), card: s.parcel_payer === "recipient" }]
      : [{ digits, body: textFor(s), card: true }];
    if (b.preview === true) return json({ ok: true, preview: true, texts: targets.map((x) => ({ to: `+1${x.digits}`, body: x.body })) });

    const SID = Deno.env.get("KOLIS_TWILIO_SID"), TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN"), FROM = Deno.env.get("KOLIS_TWILIO_FROM");
    if (!SID || !TOKEN || !FROM) return json({ ok: false, error: "sms_not_configured" }, 500);
    // Only attach the card if it actually renders (Twilio fails the WHOLE message when the
    // media URL errors or times out); otherwise the passenger still gets the instructions.
    const media = `${URL_}/functions/v1/loadq-seat-interac?id=${s.seat_id}`;
    let withMedia = false;
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
      const probe = await fetch(media, { signal: ctl.signal }); clearTimeout(tm);
      withMedia = probe.ok && (probe.headers.get("content-type") ?? "").startsWith("image/");
      await probe.arrayBuffer().catch(() => null);
    } catch { withMedia = false; }
    const sent: { to: string; sid: string | null; ok: boolean }[] = [];
    for (const x of targets) {
      const f = new URLSearchParams();
      f.set("To", `+1${x.digits}`);
      FROM.startsWith("MG") ? f.set("MessagingServiceSid", FROM) : f.set("From", FROM);
      f.set("Body", x.body);
      if (withMedia && x.card) f.append("MediaUrl", media);
      const tw = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, { method: "POST",
        headers: { Authorization: "Basic " + btoa(`${SID}:${TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f });
      const tj = await tw.json().catch(() => ({}));
      // log every text (2026-11-29)
      await fetch(`${URL_}/rest/v1/loadq_sms_log`, { method: "POST",
        headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ kind: "interac_card", to_digits: x.digits, reference: s.reference, sid: tj?.sid ?? null, ok: tw.ok,
          mms: withMedia && x.card, error: tw.ok ? null : String(tj?.message ?? "").slice(0, 200), sent_by: mj?.driver_id ?? null }) }).catch(() => {});
      sent.push({ to: `+1${x.digits}`, sid: tj?.sid ?? null, ok: tw.ok });
    }
    if (!sent[0]?.ok) return json({ ok: false, error: "sms_failed", sent }, 502);
    return json({ ok: true, sid: sent[0].sid, to: sent[0].to, mms: withMedia, sent });
  } catch (e) {
    return json({ ok: false, error: "unhandled", detail: String((e as Error)?.message ?? e).slice(0, 200) }, 500);
  }
});
