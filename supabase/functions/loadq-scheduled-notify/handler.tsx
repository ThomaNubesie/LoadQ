// loadq-scheduled-notify — rider comms for a door-to-door scheduled trip.
// POST { request_id, event }  event ∈ paid|assigned|en_route|arrived|picked_up|completed
// SMS (Twilio) + push (Expo) on every event; branded email (Resend) on assigned + completed.
// Business copies (BIZ_COPY) are BCC'd on every branded email so the operator always
// has a record. POST { request_id, event, preview_to } sends the branded email ONLY to
// preview_to (string or array) and contacts nobody else — for previewing the layout.
// Runs server-side so it fires even if the rider's app is closed. Gated by x-kolis-secret.
//
// 2026-12-18 (Thomas): the rider is NOT told when a driver takes the trip ('assigned' sends nothing — drivers can take
// and release a trip several times). The rider hears once the driver SELECTS A TIME ('eta'): the text + image card that
// Thomas approved for Cynthia Shyngera (« Votre chauffeur est confirmé » — car picture, plate, driver photo, pickup,
// destination, time, reference, app block). GET ?card=<request uuid> draws that card (Twilio fetches it).
// POST { request_id, event:'eta', preview_sms_to } sends the eta text + card ONLY to that number.
import React from "https://esm.sh/react@18.2.0";
import { ImageResponse } from "https://deno.land/x/og_edge@0.0.6/mod.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SECRET = (Deno.env.get("KOLIS_SHARED_SECRET") ?? "");
// Operator addresses BCC'd on every customer receipt / assigned email.
const BIZ_COPY = ["shaloderick@concordexpress.ca", "marketing@concordexpress.ca"];
const TW_SID = Deno.env.get("KOLIS_TWILIO_SID"), TW_TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN"), TW_FROM = Deno.env.get("KOLIS_TWILIO_FROM");
const RESEND = Deno.env.get("RESEND_API_KEY");
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const money = (c: number | null) => `$${(((c ?? 0)) / 100).toFixed(2)}`;
const URL_ = Deno.env.get("SUPABASE_URL")!;
const ORANGE = "#FF8A1A", BG = "#15171C", CARD = "#1F2229", LINE = "#2C303A", MUTED = "#9AA1AD", SOFT = "#C9CED6";
const COLOR_FR: Record<string, string> = { gray: "grise", grey: "grise", black: "noire", white: "blanche", silver: "argent", blue: "bleue",
  red: "rouge", green: "verte", beige: "beige", brown: "brune", gold: "dorée", orange: "orange", yellow: "jaune", burgundy: "bordeaux" };
const cap = (s?: string | null) => (s ?? "").trim().toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase());
const firstOf = (n?: string | null) => cap((n ?? "").trim().split(/\s+/)[0] ?? "");
let fonts: any = null;
async function loadFonts() {
  if (fonts) return fonts;
  const get = (w: number) => fetch(`https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-${w}-normal.woff`).then((r) => r.arrayBuffer());
  const [a, b, c] = await Promise.all([get(500), get(700), get(900)]);
  fonts = [{ name: "Inter", data: a, weight: 500, style: "normal" }, { name: "Inter", data: b, weight: 700, style: "normal" },
           { name: "Inter", data: c, weight: 900, style: "normal" }];
  return fonts;
}
// "8:30 PM" → ["20 h 30", "8:30 p.m."]; anything else is shown as written
function timeFrEn(eta?: string | null): [string, string] {
  const m = String(eta ?? "").match(/(\d{1,2}):(\d{2})\s*([AaPp])\.?[Mm]?/);
  if (!m) return [String(eta ?? ""), String(eta ?? "")];
  let h = parseInt(m[1], 10) % 12; if (/p/i.test(m[3])) h += 12;
  const en = `${((h + 11) % 12) + 1}:${m[2]} ${h >= 12 ? "p.m." : "a.m."}`;
  return [`${h} h ${m[2]}`.replace(/ h 00$/, " h"), en];
}
function dayFrEn(date: string): [string, string] {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  if (date === today) return ["d'aujourd'hui", "today"];
  const d = new Date(date + "T12:00:00-05:00");
  return ["du " + d.toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Toronto" }),
          "on " + d.toLocaleDateString("en-CA", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Toronto" })];
}
// "7847 Rue Tétrault, Montréal, QC H8N…" → ["7847 Rue Tétrault", "Montréal"]
const addrParts = (a?: string | null): [string, string] => { const p = String(a ?? "").split(",").map((x) => x.trim()); return [p[0] ?? "", p[1] ?? ""]; };

type Trip = { r: any; riderFirst: string; drvFirst: string; drvPhoto: string | null; make: string; model: string; color: string; plate: string; year: number | null };
async function loadTrip(id: string): Promise<Trip | null> {
  const { data: r } = await admin.from("loadq_ride_requests").select("*").eq("id", id).maybeSingle();
  if (!r || !r.driver_id) return null;
  const { data: p } = await admin.from("passengers").select("full_name").eq("id", r.passenger_id).maybeSingle();
  const { data: d } = await admin.from("drivers").select("full_name, avatar_url").eq("id", r.driver_id).maybeSingle();
  // the driver's default car, else his newest active car
  const { data: dv } = await admin.from("loadq_driver_default_vehicle").select("vehicle_id").eq("driver_id", r.driver_id).maybeSingle();
  let v: any = null;
  if (dv?.vehicle_id) v = (await admin.from("vehicles").select("make,model,color,plate,year").eq("id", dv.vehicle_id).maybeSingle()).data;
  if (!v) v = (await admin.from("vehicles").select("make,model,color,plate,year").eq("driver_id", r.driver_id).eq("is_active", true).order("created_at", { ascending: false }).limit(1).maybeSingle()).data;
  return { r, riderFirst: firstOf(p?.full_name), drvFirst: firstOf(d?.full_name), drvPhoto: d?.avatar_url ?? null,
    make: v?.make ?? "", model: v?.model ?? "", color: v?.color ?? "", plate: v?.plate ?? "", year: v?.year ?? null };
}
const carFr = (t: Trip) => [cap(t.make), cap(t.model), COLOR_FR[t.color.toLowerCase()] ?? t.color.toLowerCase()].filter(Boolean).join(" ");
const carEn = (t: Trip) => [t.color.toLowerCase(), cap(t.make), cap(t.model)].filter(Boolean).join(" ");
const carImg = (t: Trip) => {
  const u = new URL("https://cdn.imagin.studio/getImage");
  u.searchParams.set("customer", Deno.env.get("IMAGIN_KEY") ?? "img"); u.searchParams.set("make", t.make.toLowerCase().trim());
  u.searchParams.set("modelFamily", t.model.toLowerCase().trim().split(/\s+/)[0]); u.searchParams.set("zoomType", "fullscreen");
  u.searchParams.set("angle", "01"); u.searchParams.set("fileType", "png");
  if (t.year) u.searchParams.set("modelYear", String(t.year)); if (t.color) u.searchParams.set("paintId", t.color.toLowerCase().replace(/\s+/g, "-"));
  return u.toString();
};
// The approved text (Cynthia, 2026-12-18), the time being the one the driver selected.
function etaText(t: Trip): string {
  const [o, oc] = addrParts(t.r.origin_address), [dd, dc] = addrParts(t.r.dest_address);
  const [tf, te] = timeFrEn(t.r.driver_eta), [df, de] = dayFrEn(t.r.scheduled_date);
  const from = `${o}${oc ? ` (${oc})` : ""}`, to = `${dd}${dc ? ` (${dc})` : ""}`;
  const ref = t.r.pay_ref ?? "";
  return `Bonjour ${t.riderFirst}, ici LoadQ. Un chauffeur a été choisi pour votre trajet ${df}, ${from} → ${to} : ${t.drvFirst}, ${carFr(t)}${t.plate ? `, plaque ${t.plate}` : ""}. Prise en charge vers ${tf}. Réf. ${ref}.

Hi ${t.riderFirst}, this is LoadQ. A driver has been selected for your trip ${de}, ${from} → ${to}: ${t.drvFirst}, ${carEn(t)}${t.plate ? `, plate ${t.plate}` : ""}. Pickup around ${te}. Ref. ${ref}.

TÉLÉCHARGEZ L'APP LOADQ : +3 000 points offerts, promotions et offres (choisissez « Passager ») :
DOWNLOAD THE LOADQ APP: +3,000 points, deals and offers (choose "Passenger"):
https://loadq.ca/get/passager?r=${encodeURIComponent(ref)}`;
}

const Row = ({ fr, en, v, sub }: { fr: string; en: string; v: string; sub?: string }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 0", borderBottom: `2px solid ${LINE}` }}>
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", fontSize: 26, fontWeight: 700, color: SOFT }}>{fr}</div>
      <div style={{ display: "flex", fontSize: 20, color: MUTED }}>{en}</div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
      <div style={{ display: "flex", fontSize: 28, fontWeight: 700, color: "#fff", maxWidth: 600, textAlign: "right" }}>{v}</div>
      {sub ? <div style={{ display: "flex", fontSize: 22, color: MUTED, marginTop: 2 }}>{sub}</div> : null}
    </div>
  </div>
);
function Card({ t }: { t: Trip }) {
  const [o, oc] = addrParts(t.r.origin_address), [dd, dc] = addrParts(t.r.dest_address);
  const [tf, te] = timeFrEn(t.r.driver_eta), [df, de] = dayFrEn(t.r.scheduled_date);
  const dayF = df === "d'aujourd'hui" ? "Aujourd'hui" : cap(df.replace(/^du /, "")), dayE = de === "today" ? "Today" : de.replace(/^on /, "");
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 1080, height: 1680, backgroundColor: BG, fontFamily: "Inter", padding: "64px 64px 0", color: "#fff" }}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ display: "flex", fontSize: 58, fontWeight: 700, letterSpacing: 0.5 }}>LOAD<span style={{ color: ORANGE }}>Q</span></div>
        <div style={{ display: "flex", width: 30, height: 48, marginLeft: 17, backgroundColor: ORANGE, borderTopLeftRadius: 6, borderBottomLeftRadius: 6 }} />
      </div>
      <div style={{ display: "flex", marginTop: 40, fontSize: 36, fontWeight: 700, color: ORANGE }}>
        {`Bonjour ${t.riderFirst} !`}<span style={{ color: MUTED, fontWeight: 500, fontSize: 30, marginLeft: 12 }}>{`· Hi ${t.riderFirst}!`}</span>
      </div>
      <div style={{ display: "flex", fontSize: 60, fontWeight: 900, marginTop: 8 }}>Votre chauffeur est confirmé</div>
      <div style={{ display: "flex", fontSize: 30, color: MUTED, marginTop: 4 }}>Your driver is confirmed</div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 22, backgroundColor: CARD, border: `2px solid ${LINE}`, borderRadius: 24, padding: "20px 28px" }}>
        {t.make ? <img src={carImg(t)} width={600} height={290} style={{ objectFit: "cover", objectPosition: "50% 30%" }} /> : null}
        <div style={{ display: "flex", fontSize: 34, fontWeight: 700, marginTop: 10 }}>{carFr(t)}</div>
        <div style={{ display: "flex", fontSize: 24, color: MUTED }}>{cap(carEn(t))}</div>
        {t.plate ? <div style={{ display: "flex", marginTop: 6, border: "3px solid #fff", borderRadius: 8, padding: "4px 18px", fontWeight: 900, fontSize: 36, letterSpacing: 3 }}>{t.plate}</div> : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", marginTop: 22 }}>
        {t.drvPhoto ? <img src={t.drvPhoto} width={110} height={110} style={{ borderRadius: 55, border: `3px solid ${ORANGE}`, objectFit: "cover" }} /> : null}
        <div style={{ display: "flex", flexDirection: "column", marginLeft: 22 }}>
          <div style={{ display: "flex", fontSize: 36, fontWeight: 700 }}>{t.drvFirst}</div>
          <div style={{ display: "flex", fontSize: 24, color: MUTED, marginTop: 4 }}>Votre chauffeur · Your driver</div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 18 }}>
        <Row fr="Départ" en="Pickup" v={`${o}${oc ? `, ${oc}` : ""}`} />
        <Row fr="Destination" en="Drop-off" v={`${dd}${dc ? `, ${dc}` : ""}`} />
        <Row fr="Prise en charge" en="Pickup time" v={`${dayF} vers ${tf}`} sub={`${dayE} around ${te}`} />
        <Row fr="Référence" en="Reference" v={t.r.pay_ref ?? ""} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 34, border: `3px solid ${ORANGE}`, borderRadius: 24, padding: "24px 28px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 900 }}>TÉLÉCHARGEZ L&apos;APP LOADQ</div>
            <div style={{ display: "flex", fontSize: 22, color: SOFT, marginTop: 2 }}>DOWNLOAD THE LOADQ APP</div>
          </div>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 900, color: ORANGE }}>+3 000 pts</div>
        </div>
        <div style={{ display: "flex", fontSize: 23, color: SOFT, marginTop: 8 }}>Suivez votre chauffeur en direct · Track your driver live</div>
        <div style={{ display: "flex", marginTop: 16 }}>
          <img src="https://loadq.ca/assets/badge-app-store.png?v=2" height={62} style={{ height: 62 }} />
          <img src="https://loadq.ca/assets/badge-google-play.png?v=2" height={62} style={{ height: 62, marginLeft: 16 }} />
        </div>
      </div>
      <div style={{ display: "flex", marginTop: "auto", marginBottom: 44, justifyContent: "space-between", fontSize: 23, color: "#7D8490" }}>
        <span>Moving Canada one minivan at a time</span><span>support@loadq.ca</span>
      </div>
    </div>
  );
}
// text + card as one MMS (the card only if it renders — Twilio drops the whole message on a broken image); logged
async function mms(to: string, body: string, card: string, ref: string, kind: string) {
  if (!TW_SID || !TW_TOKEN || !TW_FROM || !to) return { ok: false, error: "not_configured" };
  let n = String(to).replace(/[^\d+]/g, ""); if (!n.startsWith("+")) n = n.length === 10 ? "+1" + n : "+" + n;
  let withMedia = false;
  try { const c = new AbortController(); const tm = setTimeout(() => c.abort(), 15000); const pr = await fetch(card, { signal: c.signal }); clearTimeout(tm);
        withMedia = pr.ok && (pr.headers.get("content-type") ?? "").startsWith("image/"); await pr.arrayBuffer().catch(() => null); } catch { withMedia = false; }
  const f = new URLSearchParams({ To: n, Body: body }); TW_FROM.startsWith("MG") ? f.set("MessagingServiceSid", TW_FROM) : f.set("From", TW_FROM);
  if (withMedia) f.append("MediaUrl", card);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f.toString() });
  const j: any = await res.json().catch(() => ({}));
  await admin.from("loadq_sms_log").insert({ kind, to_digits: n.replace(/\D/g, "").slice(-10), reference: ref, sid: j?.sid ?? null, ok: res.ok, mms: withMedia, error: res.ok ? null : `twilio_${res.status}` }).then(() => {}, () => {});
  return { ok: res.ok, mms: withMedia, sid: j?.sid ?? null };
}


async function sms(to: string, body: string) {
  try {
    if (!TW_SID || !TW_TOKEN || !TW_FROM || !to) return;
    let n = String(to).replace(/[^\d+]/g, ""); if (!n.startsWith("+")) n = n.length === 10 ? "+1" + n : "+" + n;
    const f = new URLSearchParams({ To: n, Body: body }); TW_FROM.startsWith("MG") ? f.set("MessagingServiceSid", TW_FROM) : f.set("From", TW_FROM);
    await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f.toString() }).catch(() => {});
  } catch { /* best-effort */ }
}
async function push(token: string | null, title: string, body: string) {
  try {
    if (!token) return;
    await fetch("https://exp.host/--/api/v2/push/send", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ to: token, title, body, sound: "default", data: { route: "/(passenger)/my-trip" } }) }).catch(() => {});
  } catch { /* best-effort */ }
}
async function email(to: string | string[], subject: string, html: string, bcc?: string[]) {
  try {
    if (!RESEND || !to || (Array.isArray(to) && !to.length)) return;
    const payload: Record<string, unknown> = { from: "LoadQ <noreply@loadq.ca>", to, subject, html };
    if (bcc && bcc.length) payload.bcc = bcc;
    await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload) }).catch(() => {});
  } catch { /* best-effort */ }
}

function brandedEmail(title: string, intro: string, rows: [string, string][], cta = true): string {
  const trs = rows.map(([k, v]) => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0"><span style="color:#98A0AE">${k}</span><b style="color:#1C2130">${v}</b></div>`).join("");
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:480px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #ECE5D9">
    <div style="background:#FF8A1A;padding:14px 16px"><span style="background:#20140A;color:#fff;font-weight:900;font-size:13px;padding:4px 9px;border-radius:6px">LoadQ</span></div>
    <div style="padding:18px 16px;color:#1C2130">
      <div style="font-size:18px;font-weight:900">${title}</div>
      <div style="font-size:13px;color:#5A6273;margin-top:8px;line-height:1.5">${intro}</div>
      <div style="background:#F5F0E7;border-radius:10px;padding:13px;margin-top:14px">${trs}</div>
      ${cta ? `<div style="background:#2F6FE0;color:#fff;text-align:center;font-weight:800;font-size:14px;padding:12px;border-radius:10px;margin-top:16px">Open LoadQ to track</div>` : ""}
      <div style="color:#98A0AE;font-size:10.5px;text-align:center;margin-top:14px;line-height:1.5">LoadQ — operated by Concord Express Co Inc. · Ottawa · loadq.ca</div>
    </div></div>`;
}

Deno.serve(async (req) => {
  // the image card (public; the request uuid is the unguessable key — Twilio fetches it)
  if (req.method === "GET") {
    const id = new URL(req.url).searchParams.get("card") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("not found", { status: 404 });
    const t = await loadTrip(id);
    if (!t) return new Response("not found", { status: 404 });
    return new ImageResponse(<Card t={t} />, { width: 1080, height: 1680, fonts: await loadFonts(), headers: { "Cache-Control": "public, max-age=120" } });
  }
  if (req.headers.get("x-kolis-secret") !== SECRET) return json({ error: "forbidden" }, 403);
  try {
    const { request_id, event, preview_to, preview_sms_to } = await req.json().catch(() => ({}));
    if (!request_id || !event) return json({ error: "request_id and event required" }, 400);

    const { data: r } = await admin.from("loadq_ride_requests").select("*").eq("id", request_id).maybeSingle();
    if (!r) return json({ error: "not_found" }, 404);

    // rider contact
    const { data: p } = await admin.from("passengers").select("full_name, phone, push_token").eq("id", r.passenger_id).maybeSingle();
    let rEmail: string | null = null;
    try { const { data: u } = await admin.auth.admin.getUserById(r.passenger_id); rEmail = u?.user?.email ?? null; } catch { /* ignore */ }
    const phone = p?.phone ?? null;
    const first = (p?.full_name ?? "").split(" ")[0] || "there";

    // driver + vehicle (for assigned/completed)
    let drvName = "", car = "", plate = "";
    if (r.driver_id) {
      const { data: d } = await admin.from("drivers").select("full_name").eq("id", r.driver_id).maybeSingle();
      drvName = d?.full_name ?? "";
      const { data: v } = await admin.from("vehicles").select("make,model,color,plate").eq("driver_id", r.driver_id).order("is_active", { ascending: false }).limit(1).maybeSingle();
      if (v) { car = [v.color, v.make, v.model].filter(Boolean).join(" "); plate = v.plate ?? ""; }
    }
    const when = `${r.scheduled_date}${r.time_block ? " · " + r.time_block.replace("-", "–") + "h" : ""}`;

    const S: Record<string, string> = {
      eta:       `LoadQ: ${drvName || "your driver"} expects to arrive around ${r.driver_eta ?? ""} on ${r.scheduled_date}.`,
      paid:      `LoadQ: booking confirmed for ${when}. Ref ${r.pay_ref}. We'll text you when a driver is assigned.`,
      assigned:  `LoadQ: driver assigned — ${drvName}${car ? " (" + car + (plate ? " · " + plate : "") + ")" : ""}. Open LoadQ to track.`,
      en_route:  `LoadQ: ${drvName || "your driver"} is on the way to ${r.origin_address}. Open LoadQ to track live.`,
      arrived:   `LoadQ: your driver has arrived at ${r.origin_address}.`,
      picked_up: `LoadQ: you're on board — en route to ${r.dest_address}.`,
      completed: `LoadQ: trip complete. Thanks for riding! Total ${money(r.fare_cents)} paid by Interac.`,
    };
    const P: Record<string, [string, string]> = {
      eta:       ["Arrival time set", `${drvName || "Your driver"} expects to arrive around ${r.driver_eta ?? ""}.`],
      paid:      ["Booking confirmed", "We'll notify you when a driver is assigned."],
      assigned:  ["Driver assigned", `${drvName}${car ? " · " + car : ""}`],
      en_route:  ["Your driver is on the way", "Tap to track live."],
      arrived:   ["Your driver has arrived", "Your driver is outside."],
      picked_up: ["You're on board", "En route to your drop-off."],
      completed: ["Trip complete", "Thanks for riding with LoadQ!"],
    };

    // 2026-12-18: nothing to the rider when a driver takes the trip.
    if (event === "assigned") return json({ ok: true, event, skipped: "rider is told when the driver selects a time" });
    // 2026-12-18: the driver selected a time → the approved text + card (and the push), once per selection.
    if (event === "eta") {
      const t = await loadTrip(request_id);
      if (!t) return json({ error: "no_driver" }, 400);
      const card = `${URL_}/functions/v1/loadq-scheduled-notify?card=${request_id}&t=${encodeURIComponent(String(r.driver_eta ?? ""))}`;
      if (preview_sms_to) return json({ preview: true, ...(await mms(String(preview_sms_to), etaText(t), card, r.pay_ref ?? "", "preview_driver_confirmed")) });
      const sent = phone ? await mms(phone, etaText(t), card, r.pay_ref ?? "", "driver_confirmed") : { ok: false, error: "no_phone" };
      if (P.eta && p?.push_token) await push(p.push_token, P.eta[0], P.eta[1]);
      return json({ ok: true, event, sent });
    }

    // Build the branded email payload for this event (completed only since 2026-12-18).
    let emailJob: { subject: string; html: string } | null = null;
    if (false && event === "assigned") {
      emailJob = { subject: "Your LoadQ driver is assigned", html: brandedEmail(
        "Your driver is assigned 🚗", `Hi ${first} — your door-to-door trip is confirmed and your driver is set.`,
        [["Driver", drvName || "—"], ["Vehicle", (car || "—") + (plate ? " · " + plate : "")],
         ["Pickup", r.origin_address || "—"], ["Drop-off", r.dest_address || "—"],
         ["When", when], ["Total paid", money(r.fare_cents) + " (Interac)"]], true) };
    }
    if (event === "completed") {
      emailJob = { subject: `LoadQ receipt — ${r.pay_ref}`, html: brandedEmail(
        "Trip complete — thank you!", `Hi ${first} — here's your receipt.`,
        [["From", r.origin_address || "—"], ["To", r.dest_address || "—"],
         ["Date", r.scheduled_date || "—"], ["Driver", drvName || "—"],
         ["Total", money(r.fare_cents)], ["Paid by", "Interac"]], false) };
    }

    // PREVIEW: send only to preview_to, contact nobody else.
    if (preview_to) {
      if (emailJob) await email(preview_to, "[PREVIEW] " + emailJob.subject, emailJob.html);
      return json({ ok: true, preview: true, event, emailed_to: emailJob ? preview_to : null });
    }

    // Normal flow: rider SMS + push always; branded email to rider (BCC operator).
    if (S[event]) await sms(phone!, S[event]);
    if (P[event] && p?.push_token) await push(p.push_token, P[event][0], P[event][1]);
    if (emailJob && rEmail) await email(rEmail, emailJob.subject, emailJob.html, BIZ_COPY);

    return json({ ok: true, event, smsed: !!phone, emailed: !!emailJob && !!rEmail, bcc: !!emailJob && !!rEmail ? BIZ_COPY : [] });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
