"use client";
// Voyages (2026-12-01; 2026-12-06: also opens inside the sheet from a driver profile, no page change) — principal admin only: every car with who travelled in it and every
// package it carried (sender → recipient), names, phones and email. Data: loadq_lead_trips
// (lead_admin_id only; anyone else gets "lead_only"). ?driver=<id> narrows to one driver.
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";
import { Contact } from "@/components/Contact";

type SeatRow = { seat_no: number; kind: "passenger" | "parcel"; name: string | null; phone: string | null; email: string | null;
  recipient_name: string | null; recipient_phone: string | null; status: string; method: string | null; fare_cents: number; reference: string };
type Trip = { entry_id: string; driver: string; driver_phone: string | null; car: string | null; zone_name: string;
  destination: string | null; status: string; at: string; seats: SeatRow[] };

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", PARCEL = "#8A5A14", GREEN = "#1F8A4C";
const fmtPhone = (p: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? ""; };
const when = (s: string) => new Date(s).toLocaleString("fr-CA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const PAY: Record<string, string> = { interac: "Interac", cash: "comptant", card: "carte" };

export function VoyagesView({ driverId, onClose }: { driverId?: string | null; onClose?: () => void }) {
  const [state, setState] = useState<"loading" | "ready" | "lead_only" | "signin" | "error">("loading");
  const [trips, setTrips] = useState<Trip[]>([]);
  const [q, setQ] = useState(""); const [days, setDays] = useState(30);
  const [driver, setDriver] = useState<string | null>(null);

  const load = async (qq: string, dd: number, drv: string | null) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return setState("signin");
    const { data } = await supabase.rpc("loadq_lead_trips", { p_driver: drv, p_days: dd, p_q: qq || null });
    if (!data?.ok) return setState(data?.error === "lead_only" ? "lead_only" : "error");
    setTrips(data.trips ?? []); setState("ready");
  };
  useEffect(() => {
    const d = driverId !== undefined ? driverId : new URLSearchParams(location.search).get("driver"); setDriver(d);
    load("", 30, d);
  }, []);
  useEffect(() => { if (state === "loading") return; const t = setTimeout(() => load(q, days, driver), 350); return () => clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q, days]);

  const people = trips.reduce((n, t) => n + t.seats.filter((s) => s.kind !== "parcel").length, 0);
  const parcels = trips.reduce((n, t) => n + t.seats.filter((s) => s.kind === "parcel").length, 0);

  return (
    <div style={{ minHeight: onClose ? "100%" : "100vh", background: "#F7F7F5", color: INK }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Voyages</span>
        {onClose
          ? <span onClick={onClose} style={{ marginLeft: "auto", cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Retour au profil</span>
          : <Link href="/sheet/me" style={{ marginLeft: "auto", textDecoration: "none", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Profil</Link>}
      </div>
      <div style={{ maxWidth: 860, margin: "0 auto", padding: "16px 16px 60px" }}>
        {state === "signin" && <div>Connectez-vous depuis la <Link href="/sheet">feuille du jour</Link>.</div>}
        {state === "lead_only" && <div style={{ color: "#B4231A", fontWeight: 700 }}>Réservé à l&apos;administrateur principal.</div>}
        {state === "error" && <div style={{ color: "#B4231A", fontWeight: 700 }}>Chargement impossible — réessayez.</div>}
        {state !== "signin" && state !== "lead_only" && (<>
          <div style={{ fontSize: 13.5, color: INK2, marginBottom: 10 }}>
            Qui a voyagé avec qui, et les colis transportés — noms, téléphones et courriels.
            {driver && <> · <b>un seul chauffeur</b> · <span onClick={() => { setDriver(null); load(q, days, null); }} style={{ color: INK2, textDecoration: "underline", cursor: "pointer" }}>tout voir</span></>}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <input id="voy-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher : nom, téléphone, courriel"
              style={{ flex: "1 1 240px", minWidth: 0, padding: "10px 12px", fontSize: 15, borderRadius: 10, border: `1.5px solid ${LINE}`, background: "#fff" }} />
            <div style={{ display: "flex", gap: 6 }}>
              {[7, 30, 90].map((d) => (
                <span key={d} onClick={() => setDays(d)} style={{ padding: "9px 12px", borderRadius: 9, fontWeight: 800, fontSize: 13, cursor: "pointer",
                  border: `1.5px solid ${days === d ? INK : LINE}`, background: days === d ? INK : "#fff", color: days === d ? "#fff" : INK2 }}>{d} j</span>
              ))}
            </div>
          </div>
          {state === "ready" && <div style={{ fontSize: 12.5, color: FAINT, marginBottom: 10 }}>{trips.length} voiture(s) · {people} passager(s) · {parcels} colis</div>}
          {state === "loading" && <div style={{ color: FAINT }}>Chargement…</div>}
          {state === "ready" && trips.length === 0 && <div style={{ color: FAINT }}>Aucun voyage trouvé.</div>}
          <div style={{ display: "grid", gap: 12 }}>
            {trips.map((t) => (
              <div key={t.entry_id} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflow: "hidden" }}>
                <div style={{ padding: "10px 14px", borderBottom: `1px solid ${LINE}`, background: "#FBFAF7" }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{t.driver}
                    {t.driver_phone && <span style={{ fontWeight: 600, color: INK2, fontSize: 13 }}> · {fmtPhone(t.driver_phone)}</span>}</div>
                  <div style={{ fontSize: 12.5, color: INK2 }}>{when(t.at)} · {t.zone_name} → {DEST[t.destination ?? ""] ?? t.destination ?? "—"}{t.car ? ` · ${t.car}` : ""}</div>
                </div>
                {t.seats.map((s) => (
                  <div key={s.seat_no + s.reference} style={{ display: "flex", gap: 10, padding: "9px 14px", borderBottom: `1px solid #F0F1F3`, alignItems: "flex-start" }}>
                    <span style={{ width: 24, height: 24, borderRadius: 12, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center",
                      fontSize: 11.5, fontWeight: 800, color: "#fff", background: s.kind === "parcel" ? PARCEL : s.status === "paid" ? GREEN : "#C9A24A" }}>{s.seat_no}</span>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>
                      <div style={{ fontWeight: 700 }}>
                        {s.kind === "parcel" && <span style={{ fontSize: 10, fontWeight: 800, color: "#fff", background: PARCEL, borderRadius: 5, padding: "1.5px 6px", marginRight: 6 }}>COLIS</span>}
                        {s.name ?? "—"}{s.phone && <span style={{ marginLeft: 8 }}><Contact phone={s.phone} size={12.5} /></span>}
                      </div>
                      {s.kind === "parcel"
                        ? <div style={{ color: PARCEL, fontWeight: 700 }}>→ {s.recipient_name ?? "?"} <Contact phone={s.recipient_phone} size={12.5} color={PARCEL} /></div>
                        : s.email ? <div><Contact email={s.email} size={12.5} /></div> : null}
                    </div>
                    <div style={{ fontSize: 12, color: s.status === "paid" ? GREEN : "#B45309", fontWeight: 700, textAlign: "right", flex: "none" }}>
                      {s.status === "paid" ? `payé ${PAY[s.method ?? ""] ?? ""}` : "à payer"}<br /><span style={{ color: FAINT, fontWeight: 600 }}>{money(s.fare_cents)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>)}
      </div>
    </div>
  );
}
