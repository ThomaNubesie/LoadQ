"use client";
// admin.loadq.ca/records — PTC licence records for the City (Thomas, 2026-12-20).
// The City's guide ("Requirements – Data sharing") says the Chief Licence Inspector may ask for trip records and we have
// 48 hours to provide them. Pick a period, check the totals, download a CSV. Reads loadq_ptc_records (lead / admins).
import { useState } from "react";
import { supabase } from "@/lib/supabase";

type Rec = Record<string, any>;
const COLS: [string, string][] = [
  ["type", "Type"], ["reference", "Reference"], ["requested_at", "Requested at"], ["fulfilled", "Fulfilled"],
  ["not_fulfilled_reason", "Reason not fulfilled"], ["start_point", "Start (FSA or place)"], ["end_point", "End (FSA or place)"],
  ["driver_full_name", "Driver full name"], ["plate", "Plate"], ["trip_start", "Trip start"], ["trip_end", "Trip end"],
  ["duration_min", "Duration (min)"], ["distance_km", "Distance (km)"], ["duration_estimated", "Duration/distance estimated"],
  ["en_route_to_pickup_min", "En route to pickup (min)"], ["passengers", "Passengers"],
  ["fare_cents", "Fare ($)"], ["accessibility_surcharge_cents", "Accessibility surcharge ($)"],
];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const local = (v: string | null) => v ? new Date(v).toLocaleString("sv-SE", { timeZone: "America/Toronto" }).slice(0, 16) : "";

export default function Records() {
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = useState(iso(today));
  const [data, setData] = useState<{ rows: Rec[]; summary: Rec } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true); setErr(null);
    const { data: d, error } = await supabase.rpc("loadq_ptc_records", { p_from: from, p_to: to });
    setBusy(false);
    if (error || !d?.ok) { setData(null); return setErr(d?.error === "forbidden" ? "Réservé à l'administrateur principal et aux admins." : "Impossible de charger les données."); }
    setData({ rows: d.rows ?? [], summary: d.summary ?? {} });
  };

  const csv = () => {
    if (!data) return;
    const cell = (k: string, v: any) => {
      if (v == null) return "";
      if (k === "fare_cents" || k === "accessibility_surcharge_cents") return (Number(v) / 100).toFixed(2);
      if (k === "requested_at" || k === "trip_start" || k === "trip_end") return local(v);
      if (typeof v === "boolean") return v ? "yes" : "no";
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [COLS.map(([, h]) => h).join(","), ...data.rows.map((r) => COLS.map(([k]) => cell(k, r[k])).join(","))];
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `concord-express-ptc-records-${from}-to-${to}.csv`;
    a.click();
  };

  const s = data?.summary;
  const box: React.CSSProperties = { background: "#fff", border: "1px solid #E3E6EB", borderRadius: 12, padding: "12px 14px" };
  return (
    <div style={{ minHeight: "100vh", background: "#F4F1EC", color: "#15171C", fontFamily: "-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif", padding: 24 }}>
      <div style={{ maxWidth: 880, margin: "0 auto" }}>
        <div style={{ fontSize: 24, fontWeight: 900 }}>LOAD<span style={{ color: "#FF8A1A" }}>Q</span> · Registres pour la Ville · PTC records</div>
        <div style={{ color: "#4A5260", fontSize: 14, margin: "6px 0 18px", lineHeight: 1.5 }}>
          Règlement 2016-272 : sur demande de l'inspecteur en chef des permis, fournir dans les 48 heures les voyages demandés, effectués et non effectués,
          avec leurs points de départ et d'arrivée, le chauffeur, la plaque et les durées. Choisissez la période puis téléchargez le fichier.
        </div>
        <div style={{ ...box, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label style={{ fontSize: 12, fontWeight: 800, color: "#4A5260" }}>DU · FROM<br />
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ marginTop: 4, fontSize: 16, padding: "8px 10px", border: "1px solid #D5DAE1", borderRadius: 8 }} /></label>
          <label style={{ fontSize: 12, fontWeight: 800, color: "#4A5260" }}>AU · TO<br />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ marginTop: 4, fontSize: 16, padding: "8px 10px", border: "1px solid #D5DAE1", borderRadius: 8 }} /></label>
          <button onClick={load} disabled={busy} style={{ background: "#15171C", color: "#fff", border: 0, borderRadius: 10, padding: "11px 18px", fontWeight: 800, fontSize: 15, cursor: "pointer" }}>{busy ? "…" : "Afficher · Show"}</button>
          {data && <button onClick={csv} style={{ background: "#FF8A1A", color: "#fff", border: 0, borderRadius: 10, padding: "11px 18px", fontWeight: 800, fontSize: 15, cursor: "pointer" }}>Télécharger CSV · Download</button>}
        </div>
        {err && <div style={{ ...box, marginTop: 12, color: "#B3261E", fontWeight: 700 }}>{err}</div>}
        {s && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 14 }}>
            {[["Demandés · Requested", s.requested], ["Effectués · Fulfilled", s.fulfilled], ["Non effectués · Not fulfilled", s.not_fulfilled],
              ["Voyages passagers · Passenger trips", s.passenger_trips_fulfilled]].map(([k, v]) => (
              <div key={k as string} style={box}><div style={{ fontSize: 11.5, fontWeight: 800, color: "#4A5260" }}>{k}</div><div style={{ fontSize: 26, fontWeight: 900, marginTop: 2 }}>{v}</div></div>))}
          </div>
        )}
        {s && (
          <div style={{ ...box, marginTop: 10, fontSize: 13.5, color: "#4A5260", lineHeight: 1.6 }}>
            Frais par voyage de la Ville (0,12 $ × {s.passenger_trips_fulfilled}) : <b style={{ color: "#15171C" }}>{(0.12 * Number(s.passenger_trips_fulfilled || 0)).toFixed(2).replace(".", ",")} $</b> ·
            Supplément d'accessibilité perçu : <b style={{ color: "#15171C" }}>{(Number(s.surcharge_cents || 0) / 100).toFixed(2).replace(".", ",")} $</b>
            <div style={{ fontSize: 12, marginTop: 4 }}>Durées et distances des places au stationnement : valeurs prévues du trajet (colonne « estimated »). Départ : heure enregistrée, sinon « Parti », sinon paiement.</div>
          </div>
        )}
        {data && data.rows.length > 0 && (
          <div style={{ ...box, marginTop: 10, overflowX: "auto", padding: 0 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead><tr>{["Type", "Demandé", "Effectué", "Départ", "Arrivée", "Chauffeur", "Plaque", "Début"].map((h) => <th key={h} style={{ textAlign: "left", padding: "8px 10px", borderBottom: "1px solid #E3E6EB", color: "#4A5260" }}>{h}</th>)}</tr></thead>
              <tbody>
                {data.rows.slice(0, 200).map((r, i) => (
                  <tr key={i} style={{ borderBottom: "1px solid #F0F1F3" }}>
                    <td style={{ padding: "6px 10px" }}>{r.type}</td><td style={{ padding: "6px 10px" }}>{local(r.requested_at)}</td>
                    <td style={{ padding: "6px 10px" }}>{r.fulfilled ? "oui" : `non${r.not_fulfilled_reason ? ` (${r.not_fulfilled_reason})` : ""}`}</td>
                    <td style={{ padding: "6px 10px" }}>{r.start_point}</td><td style={{ padding: "6px 10px" }}>{r.end_point}</td>
                    <td style={{ padding: "6px 10px" }}>{r.driver_full_name ?? ""}</td><td style={{ padding: "6px 10px" }}>{r.plate ?? ""}</td>
                    <td style={{ padding: "6px 10px" }}>{local(r.trip_start)}</td>
                  </tr>))}
              </tbody>
            </table>
            {data.rows.length > 200 && <div style={{ padding: 10, fontSize: 12, color: "#4A5260" }}>200 premières lignes affichées — le CSV contient les {data.rows.length}.</div>}
          </div>
        )}
      </div>
    </div>
  );
}
