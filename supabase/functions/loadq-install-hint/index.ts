// loadq-install-hint — passenger "deferred deep link" (2026-11-29).
//   POST { action: "mark",  intent: "passenger", platform }  ← loadq.ca/get/passager, before the store
//   POST { action: "claim", platform }                       ← the app, once, on first open
// claim returns { intent: "passenger" } when the same network (salted hash of the IP; IPv6 /64)
// visited the link in the last 60 minutes, else { intent: null }. Each mark is claimed once.
// Nothing but the hash, platform and time is stored; rows are deleted after 2 hours.
// Deployed verify_jwt = false: the page has no session and the app is not signed in yet.
const URL_ = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const svc = (x: Record<string, string> = {}) => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json", ...x });

function clientKey(req: Request): string | null {
  const raw = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") ||
              (req.headers.get("x-forwarded-for") || "").split(",")[0];
  const ip = (raw || "").trim();
  if (!ip) return null;
  // IPv6 phones rotate the low half; the /64 is the phone's network.
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") + "::/64" : ip;
}
async function hash(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${s}|${SVC.slice(-24)}`));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: svc((init.headers as Record<string, string>) ?? {}) });
  const t = await r.text();
  return { ok: r.ok, data: t ? JSON.parse(t) : null };
}
const plat = (p: unknown) => (p === "ios" || p === "android") ? p : null;
// Daily totals only (2026-12-01): loadq_link_daily, no address, no hash. Never blocks the page.
// Receipt link ?r=<reference> (2026-12-01): counted as source "recu" (or "recu_email") and stamped
// on that customer's seats. Only a well-formed reference is accepted.
// Invite link ?i=<6-char code> (2026-12-05): carried to the app's first open, then recorded as the
// new passenger's inviter (referral points at their first trip).
const inviteCode = (i: unknown) => typeof i === "string" && /^[A-Z0-9]{6}$/i.test(i) ? i.toUpperCase() : null;
const receiptRef = (r: unknown) => typeof r === "string" && /^LQ-[A-Z0-9]{3,16}$/i.test(r) ? r.toUpperCase() : null;
const receiptClick = (ref: string) => fetch(`${URL_}/rest/v1/rpc/loadq_receipt_click`, { method: "POST", headers: svc(),
  body: JSON.stringify({ p_ref: ref }) }).catch(() => null);
const linkName = (src: unknown) => {
  const s = typeof src === "string" ? src.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) : "";
  return s ? `passenger:${s}` : "passenger";
};
// 2026-12-18: visits are also counted by country — Cloudflare's two-letter code for the visitor's network, nothing personal.
let COUNTRY = "";
const bump = (link: string, platform: string | null, visit: boolean, unique: boolean, open: boolean) => Promise.all([
  fetch(`${URL_}/rest/v1/rpc/loadq_link_bump`, { method: "POST", headers: svc(),
    body: JSON.stringify({ p_link: link, p_platform: platform ?? "web", p_visit: visit, p_unique: unique, p_open: open }) }).catch(() => null),
  visit ? fetch(`${URL_}/rest/v1/rpc/loadq_link_bump_country`, { method: "POST", headers: svc(),
    body: JSON.stringify({ p_link: link, p_platform: platform ?? "web", p_country: COUNTRY, p_visit: visit, p_unique: unique }) }).catch(() => null) : null,
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false }, 405);
  COUNTRY = (req.headers.get("cf-ipcountry") || req.headers.get("x-country") || req.headers.get("x-vercel-ip-country") || "").slice(0, 2);
  try {
    const b = await req.json().catch(() => ({}));
    // the page sends the country Netlify gave it (/geo.json); a header wins if the network ever provides one
    if (!COUNTRY && typeof b.country === "string" && /^[A-Za-z?]{2}$/.test(b.country)) COUNTRY = b.country.toUpperCase();
    // A computer opening the link: count it, nothing else (no store, no app to hand over to).
    const ref = receiptRef(b.r);
    const src = ref ? (b.via === "email" ? "recu_email" : "recu") : inviteCode(b.i) ? "invite" : b.src;
    if (ref && (b.action === "visit" || b.action === "mark")) await receiptClick(ref);
    if (b.action === "visit") { await bump(linkName(src), "web", true, true, false); return json({ ok: true }); }
    const key = clientKey(req);
    if (!key) return json({ ok: true, intent: null });
    const h = await hash(key);
    // housekeeping: nothing older than 2 hours is kept
    await rest(`loadq_install_hint?created_at=lt.${new Date(Date.now() - 2 * 3600_000).toISOString()}`, { method: "DELETE" });

    if (b.action === "mark") {
      if (b.intent !== "passenger") return json({ ok: false, error: "bad_intent" }, 400);
      const recent = await rest(`loadq_install_hint?key_hash=eq.${h}&created_at=gte.${new Date(Date.now() - 3600_000).toISOString()}&select=id`);
      const seen = (recent.data ?? []).length;
      await bump(linkName(src), plat(b.platform), true, seen === 0, false);
      if (seen >= 20) return json({ ok: true });   // quietly cap repeats
      await rest("loadq_install_hint", { method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ key_hash: h, platform: plat(b.platform), intent: "passenger", ref, invite: inviteCode(b.i) }) });
      return json({ ok: true });
    }

    if (b.action === "claim") {
      const since = new Date(Date.now() - 3600_000).toISOString();
      const p = plat(b.platform);
      const q = `loadq_install_hint?key_hash=eq.${h}&claimed_at=is.null&created_at=gte.${since}` +
                (p ? `&or=(platform.is.null,platform.eq.${p})` : "") + `&order=created_at.desc&limit=1&select=id,intent,ref,invite`;
      const row = (await rest(q)).data?.[0];
      if (!row) return json({ ok: true, intent: null });
      await bump("passenger", p, false, false, true);
      // Came from a receipt: mark that customer "App installée" (2026-12-02).
      if (row.ref) await fetch(`${URL_}/rest/v1/rpc/loadq_receipt_installed`, { method: "POST", headers: svc(),
        body: JSON.stringify({ p_ref: row.ref }) }).catch(() => null);
      await rest(`loadq_install_hint?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ claimed_at: new Date().toISOString() }) });
      return json({ ok: true, intent: row.intent, invite: row.invite ?? null });
    }
    return json({ ok: false, error: "bad_action" }, 400);
  } catch (e) {
    return json({ ok: true, intent: null, note: String((e as Error)?.message ?? e).slice(0, 120) });
  }
});
