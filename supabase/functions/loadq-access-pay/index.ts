// loadq-access-pay — card payment of a driver's monthly LOADQ access ($100 + tax), 2026-12-26.
//
// POST (driver's JWT) {}              → a Stripe Checkout link for ONE month, amount from the database
//                                      (never from the client). Reuses an open link instead of minting a second.
// POST (driver's JWT) { check: true } → ask Stripe about this driver's links now (called when the app comes back).
// POST (service role) {}              → sweep every link of the last 3 days (pg_cron, every 2 minutes).
//
// A month is recorded only through loadq_record_membership_payment, once per Stripe session (the session id is the
// payment's reference, unique), and only when Stripe says paid for at least the full amount.
// Deployed with verify_jwt = true, so the role in the token is trustworthy.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@14?target=deno";

const SB = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";
const stripe = new Stripe(KEY, { apiVersion: "2024-12-18.acacia", httpClient: Stripe.createFetchHttpClient() });
const admin = createClient(SB, SRK, { auth: { persistSession: false } });

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

function claims(req: Request): { role?: string; sub?: string } {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  try { return JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; }
}

// Record every PAID, not-yet-recorded session among these. Returns how many months were added.
async function settle(rows: { session_id: string; driver_id: string }[]): Promise<number> {
  let n = 0;
  for (const r of rows) {
    try {
      const s = await stripe.checkout.sessions.retrieve(r.session_id);
      if (s.payment_status !== "paid") {
        if (s.status === "expired") await admin.from("loadq_membership_sessions").update({ state: "expired" }).eq("session_id", r.session_id);
        continue;
      }
      const { data } = await admin.rpc("loadq_membership_card_paid",
        { p_session: s.id, p_driver: r.driver_id, p_amount_cents: s.amount_total ?? 0 });
      if (data?.ok && !data?.already) n++;
    } catch { /* unreadable now; the next sweep tries again */ }
  }
  return n;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!KEY) return json({ ok: false, error: "stripe_not_configured" }, 500);
  const c = claims(req);
  const body = await req.json().catch(() => ({} as any));
  try {
    if (c.role === "service_role") {
      const { data } = await admin.from("loadq_membership_sessions").select("session_id, driver_id")
        .eq("state", "open").gte("created_at", new Date(Date.now() - 3 * 864e5).toISOString());
      return json({ ok: true, recorded: await settle(data ?? []) });
    }
    if (!c.sub) return json({ ok: false, error: "forbidden" }, 401);
    const uid = c.sub;

    const { data: mine } = await admin.from("loadq_membership_sessions").select("session_id, driver_id")
      .eq("driver_id", uid).eq("state", "open").order("created_at", { ascending: false }).limit(5);
    const recorded = await settle(mine ?? []);
    if (body.check) return json({ ok: true, recorded });

    // The driver's own status and amount, read through his own token.
    const db = createClient(SB, ANON, { global: { headers: { Authorization: req.headers.get("Authorization")! } } });
    const { data: me, error } = await db.rpc("loadq_my_membership");
    if (error || !me || me.error) return json({ ok: false, error: me?.error ?? error?.message ?? "driver_required" }, 403);
    if (recorded) return json({ ok: false, error: "already_paid", recorded });

    // An open link from the last half hour is handed back rather than a second one.
    for (const p of mine ?? []) {
      try {
        const old = await stripe.checkout.sessions.retrieve(p.session_id);
        if (old.status === "open" && old.url && old.amount_total === me.total_cents) return json({ ok: true, url: old.url, reused: true });
      } catch { /* ignore */ }
    }

    const fee = me.fee_cents as number, tax = me.tax_cents as number;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        { quantity: 1, price_data: { currency: "cad", unit_amount: fee,
            product_data: { name: "LOADQ — accès chauffeur, 1 mois / driver access, 1 month", description: `Réf. ${me.reference}` } } },
        ...(tax > 0 ? [{ quantity: 1, price_data: { currency: "cad", unit_amount: tax, product_data: { name: "TVH / HST 13 %" } } }] : []),
      ],
      client_reference_id: uid,
      metadata: { kind: "membership", driver_id: uid, reference: String(me.reference) },
      payment_intent_data: { metadata: { kind: "membership", driver_id: uid, reference: String(me.reference) } },
      success_url: "https://loadq.ca/?acces=paye",
      cancel_url: "https://loadq.ca/?acces=annule",
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });
    await admin.from("loadq_membership_sessions").insert({ session_id: session.id, driver_id: uid, amount_cents: me.total_cents });
    return json({ ok: true, url: session.url, reused: false });
  } catch (e) { return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500); }
});
