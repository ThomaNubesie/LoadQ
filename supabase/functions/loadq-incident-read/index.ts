// loadq-incident-read — reads a vehicle from an incident photo (Thomas, 2026-12-19: "could the picture fill out the vehicle
// info?"). POST { path } (a file in the incident-media bucket) by a signed-in list writer →
// { ok, plate, make, model, color, passengers, confident }. The tablet fills only the boxes still empty; the writer checks.
// Claude Opus 5.5 with a fixed JSON answer (structured output). Nothing is stored here.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "jsr:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const SCHEMA = {
  type: "object",
  properties: {
    plate: { type: ["string", "null"], description: "Licence plate exactly as printed, letters and digits, or null if not readable" },
    make: { type: ["string", "null"], description: "Vehicle make, e.g. Honda, Toyota, Dodge, or null" },
    model: { type: ["string", "null"], description: "Vehicle model, e.g. Odyssey, Sienna, Grand Caravan, or null" },
    color: { type: ["string", "null"], description: "Main body colour in English, one word, e.g. Black, White, Grey, or null" },
    passengers: { type: ["integer", "null"], description: "Number of people visibly inside or getting in the vehicle besides the driver, or null if not visible" },
    confident: { type: "boolean", description: "true only if the plate and the vehicle are clearly visible" },
  },
  required: ["plate", "make", "model", "color", "passengers", "confident"],
  additionalProperties: false,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false }, 405);
  try {
    // caller must be a list writer (or the service key, for tests)
    const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    let role: string | null = null;
    try { role = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? null; } catch { role = null; }
    const me = role === "service_role" ? null : await fetch(`${URL_}/rest/v1/rpc/loadq_list_writer_me`, { method: "POST",
      headers: { apikey: ANON, Authorization: req.headers.get("Authorization") || "", "Content-Type": "application/json" }, body: "{}" });
    const mj = me && me.ok ? await me.json() : null;
    if (role !== "service_role" && !mj?.can_write) return json({ ok: false, error: "not_a_list_writer" }, 403);

    const { path } = await req.json().catch(() => ({}));
    if (typeof path !== "string" || !path || path.includes("..")) return json({ ok: false, error: "bad_path" }, 400);
    const db = createClient(URL_, SRK, { auth: { persistSession: false } });
    // resized on the way out (1568 px is the largest the model uses); the original if transforms are unavailable
    let { data: s } = await db.storage.from("incident-media").createSignedUrl(path, 300, { transform: { width: 1568, height: 1568, resize: "contain" } });
    let res = s?.signedUrl ? await fetch(s.signedUrl) : null;
    if (!res?.ok) { ({ data: s } = await db.storage.from("incident-media").createSignedUrl(path, 300)); res = s?.signedUrl ? await fetch(s.signedUrl) : null; }
    if (!res?.ok) return json({ ok: false, error: "no_file" }, 404);
    const media = (res.headers.get("content-type") ?? "").split(";")[0];
    if (!/^image\/(jpeg|png|webp|gif)$/.test(media)) return json({ ok: false, error: "not_an_image" }, 400);
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = ""; for (const x of bytes) bin += String.fromCharCode(x);

    const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
    const msg = await client.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } } as any,
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: media as any, data: btoa(bin) } },
        { type: "text", text: "This photo was taken at a carpool pickup lot in Canada for an incident report. Read the vehicle in it: the licence plate exactly as printed (null if you cannot read every character), the make, the model, the main body colour, and how many people besides the driver are visibly in or getting into it. Do not guess: use null for anything not visible." },
      ] }],
    });
    if (msg.stop_reason === "refusal") return json({ ok: false, error: "refused" });
    const text = msg.content.find((b: any) => b.type === "text") as any;
    const v = text ? JSON.parse(text.text) : null;
    if (!v) return json({ ok: false, error: "no_answer" });
    return json({ ok: true, ...v, plate: v.plate ? String(v.plate).toUpperCase().replace(/\s+/g, " ").trim() : null });
  } catch (e) {
    if (e instanceof Anthropic.APIError) return json({ ok: false, error: `anthropic_${e.status}`, detail: e.message.slice(0, 200) }, 502);
    return json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 200) }, 500);
  }
});
