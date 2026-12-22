// loadq-scheduled — quote + create a SCHEDULED door-to-door home pickup (days ahead).
// One driver later claims/accepts and does the whole trip: home -> city -> drop-off.
// Price = $12.99 service + intercity fare (route_fares for the closest zone) +
// home-distance cost (per-km/min from the closest active zone point to the home).
// Stored as a loadq_ride_requests row (kind='scheduled'); Interac clears it via the
// usual loadq-interac-inbound matcher. POST { action:'quote', ... }.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GKEY = Deno.env.get("GOOGLE_MAPS_KEY")!;
const INTERAC_TO = Deno.env.get("KOLIS_INTERAC_ADDRESS") || "shaloderick@gmail.com";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function setting(key: string, dflt: number) {
  const { data } = await admin.from("loadq_settings").select("value").eq("key", key).maybeSingle();
  const n = data ? Number(data.value) : NaN; return isFinite(n) ? n : dflt;
}
async function geocode(address: string): Promise<{ lat: number; lng: number } | null> {
  const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${GKEY}`);
  const j = await r.json(); const loc = j?.results?.[0]?.geometry?.location;
  return loc ? { lat: loc.lat, lng: loc.lng } : null;
}
async function driveKmMin(o: { lat: number; lng: number }, d: { lat: number; lng: number }) {
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GKEY, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration" },
    body: JSON.stringify({ origin: { location: { latLng: { latitude: o.lat, longitude: o.lng } } }, destination: { location: { latLng: { latitude: d.lat, longitude: d.lng } } }, travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" }),
  });
  const j = await r.json(); const rt = j?.routes?.[0]; if (!rt) return null;
  return { km: (rt.distanceMeters || 0) / 1000, min: Math.round(parseInt(String(rt.duration)) / 60) };
}
// "8:30 PM" / "20:30" -> "20:30"; anything else -> null. The app sends 12-h labels; this used to accept only
// "HH:MM", so every preferred time was dropped (Cynthia's 12-18 trip had none).
function toHHMM(v: unknown): string | null {
  const m = String(v ?? "").trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10); const mi = parseInt(m[2], 10);
  if (m[3]) { const pm = /p/i.test(m[3]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}
function payRef(): string { let n = ""; for (let i = 0; i < 5; i++) n += Math.floor(Math.random() * 10); return "LQ-" + n; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = req.method === "POST" ? await req.json().catch(() => ({} as any)) : Object.fromEntries(new URL(req.url).searchParams);
    const action = b.action || "quote";
    if (action !== "quote") return json({ error: "unknown_action" }, 400);

    const originAddr = String(b.origin_address || b.address || "").trim();
    const dropoffAddr = String(b.dropoff_address || "").trim();
    const dest = String(b.destination_region || "").toLowerCase().trim();
    const schedDate = String(b.scheduled_date || "").trim(); // YYYY-MM-DD
    if (!originAddr || !dropoffAddr || !dest || !schedDate) return json({ error: "origin_address, dropoff_address, destination_region, scheduled_date required" }, 400);

    const o = await geocode(originAddr);
    if (!o) return json({ error: "could not geocode home address" }, 422);
    const dp = await geocode(dropoffAddr);
    if (!dp) return json({ error: "could not geocode drop-off address" }, 422);

    // Closest active zone to the home.
    const { data: zoneRows } = await admin.rpc("_loadq_closest_zone", { p_lat: o.lat, p_lng: o.lng });
    const zone = Array.isArray(zoneRows) ? zoneRows[0] : zoneRows;
    if (!zone?.zone_id) return json({ error: "no active zone to price against" }, 422);

    // Home-distance cost: driving distance from the closest zone point to the home.
    const leg = await driveKmMin({ lat: zone.lat, lng: zone.lng }, o);
    if (!leg) return json({ error: "could not route zone -> home" }, 422);
    const perKm = await setting("ondemand_per_km_cents", 100);
    const perMin = await setting("ondemand_per_min_cents", 30);
    const home_distance_cents = Math.round(leg.km * perKm + leg.min * perMin);

    // Per-seat intercity fare = driving distance (closest zone -> drop-off) x per-km,
    // rounded to the nearest $5. Auto-extrapolates to every city (from the $50/~200km basis).
    const inter = await driveKmMin({ lat: zone.lat, lng: zone.lng }, dp);
    if (!inter) return json({ error: "could not route zone -> drop-off" }, 422);
    const perKmScheduled = await setting("scheduled_per_km_cents", 25);
    const per_seat_cents = Math.max(500, Math.round((inter.km * perKmScheduled) / 500) * 500); // nearest $5, min $5

    // Ride type: 'whole' buys out the car (per_seat x capacity); 'share' = per_seat x seats.
    const rideType = String(b.ride_type) === "whole" ? "whole" : "share";
    const wholeSeats = await setting("scheduled_whole_car_seats", 6);
    // 2026-12-20 (Thomas: "whole car 3 seats"): a whole car is PRICED as 3 seats; it still books the whole car (6).
    const wholePriceSeats = await setting("scheduled_whole_car_price_seats", wholeSeats);
    const askedSeats = Math.max(1, Math.min(8, parseInt(String(b.seats ?? 1)) || 1));
    const seats = rideType === "whole" ? wholeSeats : askedSeats;

    // 2026-12-18 (Thomas): every door-to-door price ×factor (loadq_settings.scheduled_price_factor_x100000, 170303 =
    // ×1.70303) — Cynthia Shyngera's 96,51 $ trip (Tétrault, Montréal → 77 Defence St, Ottawa) becomes 164,36 $.
    // Each part is scaled after the 5 $ rounding so the parts still add up to the subtotal.
    const factor = (await setting("scheduled_price_factor_x100000", 100000)) / 100000;
    const serviceBase = await setting("scheduled_service_cents", 1299);
    // Tax by origin province (region of the closest zone).
    const ON = ["ottawa", "toronto", "kingston"];
    const NB = ["moncton"];
    const region = String(zone.region || "").toLowerCase();
    const taxRate = NB.includes(region) ? 0.15 : ON.includes(region) ? 0.13 : 0.14975; // QC default
    // PTC licence (2026-12-20): $0.12 accessibility surcharge per passenger seat (a whole car = one trip), shown in the
    // total. Added after tax; its tax treatment is to be confirmed with the accountant.
    const surOn = (await setting("ptc_passenger_surcharge_on", 0)) === 1;
    const surEach = surOn ? await setting("city_accessibility_surcharge_cents", 12) : 0;
    const price = (n: number, trips: number = n) => {
      const service_cents = Math.round(serviceBase * factor);
      const fare_total_cents = Math.round(per_seat_cents * n * factor);
      const home_cents_scaled = Math.round(home_distance_cents * factor);
      const subtotal = service_cents + fare_total_cents + home_cents_scaled;
      const tax_cents = Math.round(subtotal * taxRate);
      const surcharge_cents = surEach * trips;
      return { service_cents, fare_total_cents, home_cents_scaled, subtotal, tax_cents, surcharge_cents, total: subtotal + tax_cents + surcharge_cents };
    };

    // preview (2026-12-20, Uber-style client app): both prices for the "choose a ride" list, nothing saved.
    if (b.preview === true || b.preview === "true" || b.preview === "1") {
      const sh = price(askedSeats), wh = price(wholePriceSeats, 1);
      return json({ ok: true, preview: true, closest_zone: zone.zone_id, home_distance_km: Math.round(leg.km * 10) / 10,
        tax_rate: taxRate, fare_per_seat_cents: Math.round(per_seat_cents * factor),
        share: { seats: askedSeats, total_cents: sh.total, subtotal_cents: sh.subtotal, tax_cents: sh.tax_cents, surcharge_cents: sh.surcharge_cents },
        whole: { seats: wholeSeats, total_cents: wh.total, subtotal_cents: wh.subtotal, tax_cents: wh.tax_cents, surcharge_cents: wh.surcharge_cents } });
    }

    const { service_cents, fare_total_cents, home_cents_scaled, subtotal, tax_cents, surcharge_cents, total } = rideType === "whole" ? price(wholePriceSeats, 1) : price(seats);
    const ref = payRef();

    const { data: ins, error } = await admin.from("loadq_ride_requests").insert({
      passenger_id: b.passenger_id || null, kind: "scheduled",
      origin_address: originAddr, origin_lat: o.lat, origin_lng: o.lng,
      pickup_lat: o.lat, pickup_lng: o.lng, pickup_label: originAddr,
      dest_region: dest, dest_address: dropoffAddr, dest_lat: dp.lat, dest_lng: dp.lng,
      departure_zone_id: zone.zone_id, scheduled_date: schedDate, seats,
      ride_type: rideType, tax_cents,
      pickup_time: toHHMM(b.pickup_time),
      time_block: ["05-09","09-13","13-17","17-22"].includes(String(b.time_block)) ? String(b.time_block) : null,
      fare_cents: total, pay_ref: ref, payment_method: "interac", status: "awaiting_payment",
      notes: (b.name || b.phone) ? `${b.name ?? ""} ${b.phone ?? ""}`.trim() : null,
    }).select("id").single();
    if (error) return json({ error: "save_failed", detail: error.message }, 500);

    return json({
      ok: true, request_id: ins.id, pay_ref: ref, interac_to: INTERAC_TO, scheduled_date: schedDate, seats,
      ride_type: rideType, time_block: b.time_block ?? null, pickup_time: b.pickup_time ?? null,
      closest_zone: zone.zone_id, home_distance_km: Math.round(leg.km * 10) / 10,
      service_cents, fare_per_seat_cents: Math.round(per_seat_cents * factor), fare_to_city_cents: fare_total_cents,
      home_distance_cents: home_cents_scaled, subtotal_cents: subtotal, tax_cents, tax_rate: taxRate, surcharge_cents, total_cents: total,
    });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
