// Generic push dispatch — accepts a recipient user id and a {title, body}.
// Looks up the recipient's push_token (drivers or passengers), then sends via
// Expo. Used by client (e.g. after MessagesAPI.send) and other server jobs.
//
// Auth: requires the caller's Supabase JWT (any authenticated user can call).
// We only let a user send a push to themselves OR to a thread peer (validated
// by the messages RLS already enforcing who can DM whom).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL              = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

interface PushReq {
  recipient_id: string;
  title:        string;
  body:         string;
  data?:        Record<string, unknown>;
}

async function getRecipientToken(supabase: ReturnType<typeof createClient>, recipientId: string): Promise<string | null> {
  const { data: drv } = await supabase
    .from("drivers").select("push_token").eq("id", recipientId).maybeSingle();
  if (drv?.push_token) return drv.push_token as string;
  const { data: pas } = await supabase
    .from("passengers").select("push_token").eq("id", recipientId).maybeSingle();
  return (pas?.push_token as string | null) ?? null;
}

async function dispatchExpo(token: string, title: string, body: string, data?: Record<string, unknown>) {
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Accept-encoding": "gzip, deflate",
      "Content-Type": "application/json",
    },
    body: JSON.stringify([{
      to:    token,
      sound: "default",
      title,
      body,
      data:  data ?? {},
      channelId: "default",
      priority: "high",
    }]),
  });
  return res.json();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  let payload: PushReq;
  try {
    payload = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  if (!payload.recipient_id || !payload.title || !payload.body) {
    return new Response(JSON.stringify({ error: "Missing fields" }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // Security (audit 2026-11-27): the header above promised a peer check that did not exist —
  // anyone with the public anon key could push any title/body/deep link to any user. Now: the
  // server (service role), or a signed-in user who just messaged this recipient; for users the
  // title is their own name and the tap target is fixed (no spoofed sender, no injected links).
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  let callerRole: string | null = null;
  try { callerRole = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? null; } catch { /* */ }
  if (callerRole !== "service_role") {
    const { data: ud } = await supabase.auth.getUser(tok);
    const uid = ud?.user?.id;
    if (!uid) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const { data: recent } = await supabase.from("messages").select("id")
      .eq("sender_id", uid).eq("recipient_id", payload.recipient_id).gte("created_at", since).limit(1);
    if (!recent?.length) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "Content-Type": "application/json" } });
    const { data: me } = await supabase.from("drivers").select("full_name").eq("id", uid).maybeSingle();
    const { data: meP } = me ? { data: null } : await supabase.from("passengers").select("full_name").eq("id", uid).maybeSingle();
    payload.title = (me?.full_name || meP?.full_name || "LoadQ").slice(0, 60);
    payload.body  = String(payload.body).slice(0, 120);
    payload.data  = { kind: "message", sender_id: uid };
  }

  const token = await getRecipientToken(supabase, payload.recipient_id);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, reason: "no_token" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }

  const result = await dispatchExpo(token, payload.title, payload.body, payload.data);
  return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { "Content-Type": "application/json" } });
});
