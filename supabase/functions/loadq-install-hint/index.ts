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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    const key = clientKey(req);
    if (!key) return json({ ok: true, intent: null });
    const h = await hash(key);
    // housekeeping: nothing older than 2 hours is kept
    await rest(`loadq_install_hint?created_at=lt.${new Date(Date.now() - 2 * 3600_000).toISOString()}`, { method: "DELETE" });

    if (b.action === "mark") {
      if (b.intent !== "passenger") return json({ ok: false, error: "bad_intent" }, 400);
      const recent = await rest(`loadq_install_hint?key_hash=eq.${h}&created_at=gte.${new Date(Date.now() - 3600_000).toISOString()}&select=id`);
      if ((recent.data ?? []).length >= 20) return json({ ok: true });   // quietly cap repeats
      await rest("loadq_install_hint", { method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ key_hash: h, platform: plat(b.platform), intent: "passenger" }) });
      return json({ ok: true });
    }

    if (b.action === "claim") {
      const since = new Date(Date.now() - 3600_000).toISOString();
      const p = plat(b.platform);
      const q = `loadq_install_hint?key_hash=eq.${h}&claimed_at=is.null&created_at=gte.${since}` +
                (p ? `&or=(platform.is.null,platform.eq.${p})` : "") + `&order=created_at.desc&limit=1&select=id,intent`;
      const row = (await rest(q)).data?.[0];
      if (!row) return json({ ok: true, intent: null });
      await rest(`loadq_install_hint?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ claimed_at: new Date().toISOString() }) });
      return json({ ok: true, intent: row.intent });
    }
    return json({ ok: false, error: "bad_action" }, 400);
  } catch (e) {
    return json({ ok: true, intent: null, note: String((e as Error)?.message ?? e).slice(0, 120) });
  }
});
