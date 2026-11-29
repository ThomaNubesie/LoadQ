// loadq-writer-phone-login — tablet sign-in with the phone number on file (2026-11-28).
//
// POST { step: "send",   phone }        -> { ok: true }   (always, unless rate-limited — never
//                                          reveals whether a number belongs to a writer)
// POST { step: "verify", phone, code }  -> { ok: true, token_hash }  then the page calls
//      supabase.auth.verifyOtp({ type: "magiclink", token_hash }) to open the writer's session.
//
// Writers and admins only (loadq_writer_by_phone). Codes: 6 digits, hashed at rest, 10-minute
// life, 5 tries, max 3 per phone per 15 minutes. SMS from the LoadQ Twilio number
// (KOLIS_TWILIO_*, same as loadq-send-sms). Deployed with verify_jwt = false: the caller is,
// by definition, not signed in yet.
const URL_ = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const svc = (extra: Record<string, string> = {}) => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json", ...extra });
const digits = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);

async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const hashCode = (code: string, driver: string) => sha(`${code}:${driver}:${SVC.slice(-24)}`);

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: svc((init.headers as Record<string, string>) ?? {}) });
  const t = await r.text();
  return { ok: r.ok, data: t ? JSON.parse(t) : null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    const phone = digits(b.phone);
    if (phone.length !== 10) return json({ ok: false, error: "bad_phone" }, 400);

    if (b.step === "send") {
      // rate limit per phone
      const since = new Date(Date.now() - 15 * 60_000).toISOString();
      const recent = await rest(`loadq_phone_login_code?phone=eq.${phone}&created_at=gte.${since}&select=id`);
      if ((recent.data ?? []).length >= 3) return json({ ok: false, error: "too_many", retry_minutes: 15 }, 429);

      const who = await rest("rpc/loadq_writer_by_phone", { method: "POST", body: JSON.stringify({ p_digits: phone }) });
      const w = (who.data ?? [])[0];
      if (!w) return json({ ok: true });   // same answer as success: don't reveal who is a writer

      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
      await rest("loadq_phone_login_code", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({
        driver_id: w.driver_id, phone, code_hash: await hashCode(code, w.driver_id),
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }) });

      const SID = Deno.env.get("KOLIS_TWILIO_SID"), TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN"), FROM = Deno.env.get("KOLIS_TWILIO_FROM");
      if (!SID || !TOKEN || !FROM) return json({ ok: false, error: "sms_not_configured" }, 500);
      const f = new URLSearchParams();
      f.set("To", `+1${phone}`);
      FROM.startsWith("MG") ? f.set("MessagingServiceSid", FROM) : f.set("From", FROM);
      f.set("Body", `LOADQ : votre code de connexion à la feuille est ${code}. Valide 10 minutes.\nLOADQ: your sheet sign-in code is ${code}. Valid 10 minutes.`);
      const tw = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
        method: "POST", headers: { Authorization: "Basic " + btoa(`${SID}:${TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f });
      // log the text — never the code itself (2026-11-29)
      await rest("loadq_sms_log", { method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ kind: "login_code", to_digits: phone, ok: tw.ok, sent_by: w.driver_id }) }).catch(() => null);
      if (!tw.ok) return json({ ok: false, error: "sms_failed" }, 502);
      return json({ ok: true });
    }

    if (b.step === "verify") {
      const code = String(b.code ?? "").replace(/\D/g, "");
      if (code.length !== 6) return json({ ok: false, error: "bad_code" }, 400);
      const now = new Date().toISOString();
      const row = await rest(`loadq_phone_login_code?phone=eq.${phone}&used_at=is.null&expires_at=gt.${now}&order=created_at.desc&limit=1&select=id,driver_id,code_hash,attempts`);
      const c = (row.data ?? [])[0];
      if (!c) return json({ ok: false, error: "expired" }, 400);
      if (c.attempts >= 5) return json({ ok: false, error: "too_many_attempts" }, 429);
      if (c.code_hash !== await hashCode(code, c.driver_id)) {
        await rest(`loadq_phone_login_code?id=eq.${c.id}`, { method: "PATCH", body: JSON.stringify({ attempts: c.attempts + 1 }) });
        return json({ ok: false, error: "wrong_code", tries_left: Math.max(0, 4 - c.attempts) }, 400);
      }
      await rest(`loadq_phone_login_code?id=eq.${c.id}`, { method: "PATCH", body: JSON.stringify({ used_at: now }) });

      // Re-check they are still a writer, then mint a one-time sign-in for THEIR account.
      const who = await rest("rpc/loadq_writer_by_phone", { method: "POST", body: JSON.stringify({ p_digits: phone }) });
      const w = (who.data ?? [])[0];
      if (!w || w.driver_id !== c.driver_id) return json({ ok: false, error: "not_a_writer" }, 403);
      const gl = await fetch(`${URL_}/auth/v1/admin/generate_link`, { method: "POST", headers: svc(),
        body: JSON.stringify({ type: "magiclink", email: w.email }) });
      const l = await gl.json().catch(() => ({}));
      const token_hash = l?.hashed_token ?? l?.properties?.hashed_token;
      if (!gl.ok || !token_hash) return json({ ok: false, error: "session_failed" }, 500);
      return json({ ok: true, token_hash, name: w.full_name });
    }
    return json({ ok: false, error: "bad_step" }, 400);
  } catch (e) {
    return json({ ok: false, error: "unhandled", detail: String((e as Error)?.message ?? e).slice(0, 200) }, 500);
  }
});
