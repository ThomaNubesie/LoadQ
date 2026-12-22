import { createClient } from "jsr:@supabase/supabase-js@2";
const URL_ = Deno.env.get("SUPABASE_URL");
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const TW_SID = Deno.env.get("KOLIS_TWILIO_SID");
const TW_TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN");
const TW_FROM = Deno.env.get("KOLIS_TWILIO_FROM");
const RESEND = Deno.env.get("RESEND_API_KEY");
const json = (b, s = 200)=>new Response(JSON.stringify(b, null, 1), {
    status: s,
    headers: {
      "Content-Type": "application/json"
    }
  });
const money = (c)=>(c / 100).toFixed(2).replace(".", ",") + " $";
const esc = (s)=>String(s ?? "").replace(/[&<>]/g, (c)=>({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;"
    })[c]);
const dt = (s)=>new Date(s).toLocaleString("fr-CA", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/Toronto"
  });
// Zone ids carry the city as a prefix (ottawa-universal-grocery); a passenger should see a
// place, not a slug.
const place = (z)=>String(z ?? "").split("-").slice(1).join(" ").replace(/\b\w/g, (m)=>m.toUpperCase()) || String(z ?? "");
const city = (z)=>(String(z ?? "").split("-")[0] || "").replace(/\b\w/g, (m)=>m.toUpperCase());
// Security (audit 2026-11-27): cron 37 is the only caller and sent no key, so anyone could
// re-send any passenger's receipt (and read its details) by seat id. Cron 37 now sends the
// service key; this function is deployed with verify_jwt = true, which makes the role claim
// below trustworthy (the gateway has verified the signature).
function role(req) {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  try {
    return JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? null;
  } catch  {
    return null;
  }
}
// ── Estimated delivery of a parcel (Thomas, 2026-12-17): departure + drive lot → Berri + drive Berri → delivery point
// + 45 min. Berri is the Montréal hub; for any other destination it is departure + drive lot → delivery point + 45 min.
// Computed once (Google Routes, no traffic), kept on the seat (loadq_seats.parcel_eta) so the card shows the same time.
const GKEY = Deno.env.get("GOOGLE_MAPS_KEY") ?? "";
const BERRI = { lat: 45.515073, lng: -73.559512 };
type LL = { lat: number; lng: number };
async function geocode(address: string): Promise<LL | null> {
  if (!GKEY || !address.trim()) return null;
  const d = await (await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=ca&key=${GKEY}`)).json();
  if (d.status !== "OK" || !d.results?.length) return null;
  const l = d.results[0].geometry.location; return { lat: l.lat, lng: l.lng };
}
async function driveMinutes(o: LL, d: LL): Promise<number | null> {
  if (!GKEY) return null;
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GKEY, "X-Goog-FieldMask": "routes.duration" },
    body: JSON.stringify({ origin: { location: { latLng: { latitude: o.lat, longitude: o.lng } } },
      destination: { location: { latLng: { latitude: d.lat, longitude: d.lng } } }, travelMode: "DRIVE" }) });
  const j = await r.json().catch(() => null);
  const s = j?.routes?.[0]?.duration; return s ? Math.round(parseInt(String(s), 10) / 60) : null;
}
// "Namur" alone geocodes to the town of Namur (QC): anchor a bare place to the destination city ("Namur, Montréal, QC").
const CITY: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const withCity = (a: string, dest: string | null) => {
  const c = CITY[dest ?? ""]; if (!a.trim() || !c) return a;
  return new RegExp(c.normalize("NFD").replace(/[\u0300-\u036f]/g, ""), "i").test(a.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) ? a : `${a}, ${c}, QC`;
};
async function parcelEta(db: any, seatId: string, departedAt: string): Promise<string | null> {
  try {
    const { data: s } = await db.from("loadq_seats").select("zone_id, destination, parcel_dropoff_zone, parcel_dropoff_address, dropoff_note, parcel_eta").eq("id", seatId).single();
    if (!s) return null;
    if (s.parcel_eta) return s.parcel_eta;
    const zone = async (id: string | null) => {
      if (!id) return null;
      const { data: z } = await db.from("zones").select("latitude, longitude").eq("id", id).single();
      return z?.latitude != null ? { lat: Number(z.latitude), lng: Number(z.longitude) } : null;
    };
    const origin = await zone(s.zone_id); if (!origin) return null;
    const drop = s.parcel_dropoff_zone && !s.dropoff_note && !s.parcel_dropoff_address ? await zone(s.parcel_dropoff_zone)
      : await geocode(withCity(String(s.dropoff_note || s.parcel_dropoff_address || ""), s.destination)) ?? await zone(s.parcel_dropoff_zone);
    let mins: number | null;
    if (s.destination === "montreal") {
      const a = await driveMinutes(origin, BERRI); if (a == null) return null;
      const b = drop ? await driveMinutes(BERRI, drop) : 0; if (b == null) return null;
      mins = a + b;
    } else {
      if (!drop) return null;
      mins = await driveMinutes(origin, drop);
    }
    if (mins == null) return null;
    const eta = new Date(new Date(departedAt).getTime() + (mins + 45) * 60000).toISOString();
    await db.from("loadq_seats").update({ parcel_eta: eta }).eq("id", seatId);
    return eta;
  } catch { return null; }
}
const etaFr = (iso: string) => "vers " + new Date(iso).toLocaleString("fr-CA", { timeZone: "America/Toronto", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/(\d{1,2}):(\d{2})/, "$1 h $2");
const etaEn = (iso: string) => "around " + new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

Deno.serve(async (req)=>{
  if (role(req) !== "service_role") return new Response(JSON.stringify({
    error: "unauthorized"
  }), {
    status: 401,
    headers: {
      "Content-Type": "application/json"
    }
  });
  const db = createClient(URL_, SRK, {
    auth: {
      persistSession: false
    }
  });
  try {
    const b = await req.json().catch(()=>({}));
    // Read-only check (2026-12-18): what Twilio sent to a number on a day — to confirm a text went out.
    if (b.twilio_check && b.day) {
      const sid = Deno.env.get("KOLIS_TWILIO_SID"), tok = Deno.env.get("KOLIS_TWILIO_TOKEN");
      const q = new URLSearchParams({ To: "+1" + String(b.twilio_check).replace(/\D/g, "").slice(-10), DateSent: String(b.day), PageSize: "20" });
      const tw = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json?${q}`, { headers: { Authorization: "Basic " + btoa(`${sid}:${tok}`) } });
      const j = await tw.json().catch(() => ({}));
      return new Response(JSON.stringify({ ok: tw.ok, messages: (j.messages ?? []).map((m: any) => ({ at: m.date_sent, status: m.status,
        media: m.num_media, error: m.error_code, start: String(m.body ?? "").slice(0, 70) })) }), { headers: { "Content-Type": "application/json" } });
    }
    // Test only (2026-12-17): compute a parcel's estimated delivery without sending anything; nothing is stored.
    if (b.eta_test && b.departed_at) {
      const { data: before } = await db.from("loadq_seats").select("parcel_eta").eq("id", b.eta_test).single();
      const eta = await parcelEta(db, String(b.eta_test), String(b.departed_at));
      if (!before?.parcel_eta) await db.from("loadq_seats").update({ parcel_eta: null }).eq("id", b.eta_test);
      return new Response(JSON.stringify({ ok: true, eta, fr: eta ? etaFr(eta) : null, en: eta ? etaEn(eta) : null }), { headers: { "Content-Type": "application/json" } });
    }
    // 2026-12-17: every parcel gets its estimated delivery at departure (the driver app shows it), paid or not.
    if (!b.eta_test) {
      const { data: etaDue } = await db.rpc("loadq_parcels_eta_due");
      for (const x of (etaDue ?? []) as any[]) await parcelEta(db, x.seat_id, x.departed_at);
    }
    let due;
    if (b.seat_id) {
      // A named seat is an explicit instruction, so the stamp does not gate it. This is how a
      // receipt gets re-sent when the first attempt went out on one channel only.
      const { data, error } = await db.rpc("loadq_seat_receipt_for", {
        p_seat: b.seat_id
      });
      if (error) return json({
        ok: false,
        error: error.message
      }, 500);
      due = data ? [
        data
      ] : [];
    } else if (Array.isArray(b.trip_refs)) {
      // Catch-up (2026-12-02, Thomas: "receipts 3 at 9:00"): customers whose seat row is gone,
      // rebuilt from loadq_seat_trips. Explicit list only; nothing is stamped (no seat row).
      due = [];
      for (const ref of b.trip_refs.slice(0, 50)){
        const { data } = await db.rpc("loadq_trip_receipt_for", {
          p_ref: String(ref)
        });
        for (const x of data ?? [])due.push(x);
      }
    } else {
      const { data, error } = await db.rpc("loadq_seat_receipts_due", {
        p_limit: 50
      });
      if (error) return json({
        ok: false,
        error: error.message
      }, 500);
      due = data ?? [];
    }
    // ONE receipt per customer (2026-11-29): seats sharing a group reference — or the same car and
    // the same phone — go out together with the total. Each seat is still stamped individually.
    const groups = new Map();
    for (const r of due){
      const k = r.group_key ?? r.seat_id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const HOW = {
      card: "carte / card",
      interac: "Interac",
      cash: "comptant / cash",
      credit: "crédit / credit"
    };
    const out = [];
    for (const rows of groups.values()){
      rows.sort((a, b)=>a.seat_no - b.seat_no);
      const r = {
        ...rows[0],
        fare_cents: rows.reduce((n, x)=>n + (x.fare_cents ?? 0), 0)
      };
      const seatsFr = rows.length > 1 ? `Places ${rows.map((x)=>x.seat_no).join(", ")}` : `Place ${r.seat_no}`;
      const seatsEn = rows.length > 1 ? `Seats ${rows.map((x)=>x.seat_no).join(", ")}` : `Seat ${r.seat_no}`;
      const rec = {
        seat_ids: rows.map((x)=>x.seat_id),
        reference: r.reference,
        name: r.name,
        seats: rows.length
      };
      const route = `${place(r.zone)}, ${city(r.zone)} → ${(r.destination ?? "").replace(/\b\w/g, (m)=>m.toUpperCase())}`;
      const car = [
        r.vehicle,
        r.plate
      ].filter(Boolean).join(" · ");
      // Receipt at departure (2026-12-10): a seat still unpaid is « à payer au chauffeur », not « payé ».
      const paidRows = rows.filter((x)=>x.status !== "awaiting"), dueRows = rows.filter((x)=>x.status === "awaiting");
      const paidC = paidRows.reduce((n, x)=>n + (x.fare_cents ?? 0), 0), dueC = dueRows.reduce((n, x)=>n + (x.fare_cents ?? 0), 0);
      const how = [
        ...new Set(paidRows.map((x)=>HOW[x.method] ?? "Interac"))
      ].join(" + ");
      const dueLine = `À payer au chauffeur / To pay to the driver${r.driver_first ? ` (${r.driver_first})` : ""} : ${money(dueC)}`;
      const moneyLines = [
        paidC ? `Payé / Paid : ${money(paidC)} (${how})` : "",
        dueC ? dueLine : ""
      ].filter(Boolean).join("\n");
      // Per-customer link (2026-12-01, Thomas: track clicks on the receipt text). ?r=<reference>
      // lets loadq-install-hint mark THIS customer's seats as clicked (loadq_receipt_click).
      const appLink = `https://loadq.ca/get/passager?r=${encodeURIComponent(r.reference)}`;
      // A parcel is not a trip: it names both parties and where it is handed over, and
      // nobody "travelled" (2026-12-13).
      const isParcel = r.kind_seat === "parcel";
      const eta = isParcel && r.departed_at ? await parcelEta(db, r.seat_id, r.departed_at) : null;
      const parcelLines = isParcel ? [
        `Expéditeur / Sender : ${r.name ?? "—"}`,
        `Destinataire / Recipient : ${r.recipient_name ?? "—"}`,
        // 2026-12-17 (Thomas): where it left from and where it is delivered
        `Départ / From : ${place(r.zone)}, ${city(r.zone)}`,
        `Livraison / Delivery : ${r.dropoff_note ?? (r.destination ?? "").replace(/\b\w/g, (m)=>m.toUpperCase())}`,
        eta ? `Livraison estimée : ${etaFr(eta)}\nEstimated delivery: ${etaEn(eta)}` : ""
      ].filter(Boolean).join("\n") + "\n" : "";
      const sms = `LoadQ — ${isParcel ? "reçu de colis / parcel receipt" : "reçu / receipt"}

${dt(r.departed_at)}
${route}
${parcelLines}${isParcel ? r.driver : `${seatsFr} · ${r.driver}`}${car ? "\n" + car : ""}

${moneyLines}
Réf. ${r.reference}

${isParcel ? "Merci d'avoir expédié avec LoadQ.\nThank you for shipping with LoadQ." : "Merci d'avoir voyagé avec LoadQ.\nThank you for travelling with LoadQ."}

TÉLÉCHARGEZ L'APP LOADQ : +3 000 points offerts, promotions et offres (choisissez « Passager ») :
DOWNLOAD THE LOADQ APP: +3,000 points, deals and offers (choose "Passenger"):
${appLink}
support@loadq.ca`;
      // ── SMS ──────────────────────────────────────────────────────────────────────────
      if (b.email_only) {
        rec.sms = {
          ok: false,
          error: "skipped_email_only"
        };
      } else if (r.phone && TW_SID && TW_TOKEN && TW_FROM) {
        let to = String(r.phone).replace(/[^\d+]/g, "");
        if (!to.startsWith("+")) to = to.length === 10 ? "+1" + to : "+" + to;
        const f = new URLSearchParams({
          To: to,
          Body: sms
        });
        TW_FROM.startsWith("MG") ? f.set("MessagingServiceSid", TW_FROM) : f.set("From", TW_FROM);
        // The receipt as an image card (2026-12-03, Thomas: "make the receipts mms with image card"),
        // only when the card renders — Twilio drops the whole message on a broken image. Not for the
        // catch-up mode (the seat row is gone, so there is no card to draw).
        let withMedia = false;
        // the card says « payé » — only for a fully paid receipt
        if (!Array.isArray(b.trip_refs) && rows[0]?.seat_id && dueC === 0) {
          const media = `${Deno.env.get("SUPABASE_URL")}/functions/v1/loadq-receipt-card?seat=${rows[0].seat_id}`;
          try {
            const ctl = new AbortController();
            const tm = setTimeout(()=>ctl.abort(), 12000);
            const probe = await fetch(media, {
              signal: ctl.signal
            });
            clearTimeout(tm);
            withMedia = probe.ok && (probe.headers.get("content-type") ?? "").startsWith("image/");
            await probe.arrayBuffer().catch(()=>null);
          } catch  {
            withMedia = false;
          }
          if (withMedia) f.append("MediaUrl", media);
        }
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`),
            "Content-Type": "application/x-www-form-urlencoded"
          },
          body: f.toString()
        });
        rec.sms = res.ok ? {
          ok: true,
          sid: (await res.json()).sid
        } : {
          ok: false,
          error: `twilio_${res.status}`
        };
        // 2026-12-13 (Thomas: "sender and recipient"): a parcel has two parties and both
        // are owed the receipt — the sender paid for it, the recipient is the one it is
        // handed to. Same body and same card; only the destination changes. Failures here
        // never affect rec.sms, so a dead recipient number cannot make the seat look unsent
        // and retry forever (LQ-TU7U's 263-588-1496 is well-formed and undeliverable).
        const rcpt = String(r.recipient_phone ?? "").replace(/\D/g, "").slice(-10);
        const sndr = String(r.phone ?? "").replace(/\D/g, "").slice(-10);
        if (r.kind_seat === "parcel" && rcpt.length === 10 && rcpt !== sndr) {
          try {
            const g = new URLSearchParams(f);
            g.set("To", "+1" + rcpt);
            const res2 = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
              method: "POST",
              headers: {
                Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`),
                "Content-Type": "application/x-www-form-urlencoded"
              },
              body: g.toString()
            });
            rec.sms_recipient = res2.ok ? {
              ok: true,
              sid: (await res2.json()).sid
            } : {
              ok: false,
              error: `twilio_${res2.status}`
            };
          } catch (e) {
            rec.sms_recipient = {
              ok: false,
              error: String(e?.message ?? e)
            };
          }
          // 2026-12-18: the recipient's copy is logged too (it was sent but never recorded)
          await db.from("loadq_sms_log").insert({ kind: "receipt_recipient", to_digits: rcpt, reference: r.reference,
            sid: rec.sms_recipient?.sid ?? null, ok: !!rec.sms_recipient?.ok, mms: withMedia,
            error: rec.sms_recipient?.ok ? null : rec.sms_recipient?.error ?? null }).then(()=>{}, ()=>{});
        }
        // log every text (2026-11-29)
        await db.from("loadq_sms_log").insert({
          kind: "receipt",
          to_digits: to.replace(/\D/g, "").slice(-10),
          reference: r.reference,
          sid: rec.sms.sid ?? null,
          ok: !!rec.sms.ok,
          mms: withMedia,
          error: rec.sms.ok ? null : rec.sms.error
        }).then(()=>{}, ()=>{});
      } else rec.sms = {
        ok: false,
        error: r.phone ? "twilio_not_configured" : "no_phone"
      };
      // ── email, only when Stripe gave us one ──────────────────────────────────────────
      if (r.email && RESEND) {
        const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;color:#15171C">
<div style="font-size:24px;font-weight:900;letter-spacing:-.5px">Load<span style="color:#FF8A1A">Q</span></div>
<div style="color:#6B7280;font-size:13px;margin:2px 0 18px">${isParcel ? "Reçu de colis · Parcel receipt" : "Reçu de voyage · Trip receipt"}</div>
<table width="100%" style="font-size:13px;border-collapse:collapse">
<tr><td style="color:#6B7280;padding:4px 0">Date</td><td align="right">${esc(dt(r.departed_at))}</td></tr>
<tr><td style="color:#6B7280;padding:4px 0">Trajet / Route</td><td align="right">${esc(route)}</td></tr>
${isParcel /* 2026-12-13: a parcel email names both parties and the drop-off, not a seat */
  ? `<tr><td style="color:#6B7280;padding:4px 0">Expéditeur / Sender</td><td align="right">${esc(r.name ?? "—")}</td></tr>
<tr><td style="color:#6B7280;padding:4px 0">Destinataire / Recipient</td><td align="right">${esc(r.recipient_name ?? "—")}</td></tr>
<tr><td style="color:#6B7280;padding:4px 0">Départ / From</td><td align="right">${esc(`${place(r.zone)}, ${city(r.zone)}`)}</td></tr>
<tr><td style="color:#6B7280;padding:4px 0">Livraison / Delivery</td><td align="right">${esc(r.dropoff_note ?? (r.destination ?? "").replace(/\b\w/g, (m)=>m.toUpperCase()))}</td></tr>
${eta ? `<tr><td style="color:#6B7280;padding:4px 0">Livraison estimée / Estimated delivery</td><td align="right">${esc(etaFr(eta))}<br><span style="color:#6B7280">${esc(etaEn(eta))}</span></td></tr>` : ""}`
  : `<tr><td style="color:#6B7280;padding:4px 0">Place / Seat</td><td align="right">${esc(seatsFr.replace(/^Places? /, ""))}</td></tr>`}
<tr><td style="color:#6B7280;padding:4px 0">Chauffeur / Driver</td><td align="right">${esc(r.driver)}</td></tr>
${car ? `<tr><td style="color:#6B7280;padding:4px 0">Véhicule / Vehicle</td><td align="right">${esc(car)}</td></tr>` : ""}
${paidC ? `<tr><td style="color:#6B7280;padding:4px 0">Paiement / Payment</td><td align="right">${esc(how)}</td></tr>` : ""}
<tr><td style="color:#6B7280;padding:4px 0">Référence</td><td align="right"><code>${esc(r.reference)}</code></td></tr>
${paidC ? `<tr><td style="padding:11px 0 0;border-top:2px solid #15171C;font-weight:800;font-size:16px">Total payé / Paid</td>
    <td align="right" style="padding:11px 0 0;border-top:2px solid #15171C;font-weight:800;font-size:16px">${money(paidC)}</td></tr>` : ""}
${dueC ? `<tr><td style="padding:11px 0 0;border-top:2px solid #C62828;font-weight:800;font-size:16px;color:#C62828">À payer au chauffeur / To pay to the driver${r.driver_first ? ` (${esc(r.driver_first)})` : ""}</td>
    <td align="right" style="padding:11px 0 0;border-top:2px solid #C62828;font-weight:800;font-size:16px;color:#C62828">${money(dueC)}</td></tr>` : ""}
</table>
<div style="color:#6B7280;font-size:11px;line-height:1.6;margin-top:20px;border-top:1px solid #E5E7EB;padding-top:12px">
${isParcel ? "Merci d'avoir expédié avec LoadQ. / Thank you for shipping with LoadQ." : "Merci d'avoir voyagé avec LoadQ. / Thank you for travelling with LoadQ."}<br>
</div>
<div style="margin-top:18px;border:2px solid #FF8A1A;border-radius:14px;padding:14px 16px;text-align:center">
<div style="font-size:19px;font-weight:900;color:#15171C;letter-spacing:.3px">TÉLÉCHARGEZ L'APP LOADQ</div>
<div style="font-size:12px;color:#6B7280;margin-top:2px">DOWNLOAD THE LOADQ APP</div>
<div style="font-size:15px;font-weight:800;color:#FF8A1A;margin-top:6px">+3 000 points offerts · promotions, offres et points</div>
<div style="font-size:12px;color:#6B7280">+3,000 points · deals, offers and points</div>
<div style="margin-top:12px">
<a href="${appLink}&amp;via=email"><img src="https://loadq.ca/assets/badge-app-store.png?v=2" alt="App Store" height="44" style="height:44px;margin:4px"></a>
<a href="${appLink}&amp;via=email"><img src="https://loadq.ca/assets/badge-google-play.png?v=2" alt="Google Play" height="44" style="height:44px;margin:4px"></a>
</div></div>
<div style="color:#6B7280;font-size:11px;line-height:1.6;margin-top:14px">
Concord Express Co Inc. · LoadQ · support@loadq.ca
</div></div>`;
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${RESEND}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: "LoadQ <noreply@loadq.ca>",
            to: [
              r.email
            ],
            reply_to: "support@loadq.ca",
            subject: `LoadQ — reçu ${money(r.fare_cents)} · ${route}`,
            html
          })
        });
        rec.email = res.ok ? {
          ok: true,
          id: (await res.json()).id
        } : {
          ok: false,
          error: `resend_${res.status}`
        };
      } else rec.email = {
        ok: false,
        error: r.email ? "resend_not_configured" : "no_email"
      };
      // Stamped only if the passenger actually heard from us.
      if (rec.sms?.ok || rec.email?.ok) {
        for (const x of rows)await db.rpc("loadq_seat_receipt_sent", {
          p_seat: x.seat_id,
          p_via: rec.sms?.ok ? "sms" : "email"
        });
        rec.sent = true;
      } else {
        rec.sent = false;
        // 2026-12-02: count the failure; a number Twilio rejects (400) is not retried (257 retries on LQ-2CNE).
        const err = rec.sms?.error && rec.sms.error !== "skipped_email_only" ? rec.sms.error : rec.email?.error ?? "unknown";
        for (const x of rows)await db.rpc("loadq_seat_receipt_failed", {
          p_seat: x.seat_id,
          p_error: err
        }).then(()=>{}, ()=>{});
      }
      out.push(rec);
    }
    const sent = out.filter((r)=>r.sent).length;
    if (sent) console.log("passenger receipts sent:", out.filter((r)=>r.sent).map((r)=>r.reference).join(", "));
    return json({
      ok: true,
      due: out.length,
      sent,
      receipts: out
    });
  } catch (e) {
    return json({
      ok: false,
      error: String(e?.message ?? e)
    }, 500);
  }
});
