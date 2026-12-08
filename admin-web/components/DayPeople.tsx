"use client";
// « Équipe du jour » — who worked on a given day, for the principal admin (Thomas, 2026-12-08). Any day in the
// last 3 months. Two tabs: staff who wrote the sheet, drivers who worked. Data: loadq_day_people.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#EEF0F3";
type Staff = { id: string; name: string; first_at: string; last_at: string; actions: number; departures: number; lots: string | null; cash_cents: number };
type Drv = { id: string; name: string; first_at: string | null; lots: string | null; departures: number; departed_at: string | null;
  avg_load_min: number | null; clients: number; paid_cents: number; owing_cents: number };

const torontoDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const hm = (s: string | null) => (s ? new Date(s).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : "—");
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const dur = (a: string, b: string) => { const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };

export function DayPeople({ onClose }: { onClose: () => void }) {
  const [day, setDay] = useState(torontoDay());
  const [tab, setTab] = useState<"staff" | "drivers">("staff");
  const [data, setData] = useState<{ staff: Staff[]; drivers: Drv[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const min = torontoDay(new Date(Date.now() - 92 * 86400_000));

  useEffect(() => {
    setData(null); setErr(null);
    supabase.rpc("loadq_day_people", { p_day: day }).then(({ data: d }) => {
      if (!d?.ok) return setErr(d?.error === "lead_only" ? "Réservé à l'administrateur principal." : d?.error === "too_old" ? "Plus de 3 mois : choisissez une date plus récente." : "Chargement impossible.");
      setData({ staff: d.staff ?? [], drivers: d.drivers ?? [] });
    });
  }, [day]);

  // Copy as a spreadsheet (tab-separated), same as the clients list.
  const copy = async () => {
    if (!data) return;
    const rows = tab === "staff"
      ? [["Nom", "Début", "Fin", "Durée", "Actions", "Départs inscrits", "Comptant reçu", "Lots"],
         ...data.staff.map((s) => [s.name, hm(s.first_at), hm(s.last_at), dur(s.first_at, s.last_at), s.actions, s.departures, money(s.cash_cents), s.lots ?? ""])]
      : [["Chauffeur", "Arrivé", "Lots", "Départs", "Heures de départ", "Chargement moyen (min)", "Clients", "Payé", "Non payé"],
         ...data.drivers.map((d) => [d.name, hm(d.first_at), d.lots ?? "", d.departures, d.departed_at ?? "", d.avg_load_min ?? "", d.clients, money(d.paid_cents), money(d.owing_cents)])];
    await navigator.clipboard?.writeText(rows.map((r) => r.join("\t")).join("\n"));
    setCopied(true); setTimeout(() => setCopied(false), 2500);
  };

  const th = { textAlign: "left", padding: "8px 10px", fontSize: 11.5, fontWeight: 800, color: FAINT, borderBottom: `1px solid ${LINE}`, whiteSpace: "nowrap" } as const;
  const td = { padding: "8px 10px", fontSize: 13.5, borderBottom: `1px solid ${GRID}`, whiteSpace: "nowrap" } as const;
  const num = { ...td, textAlign: "right" } as const;

  return (
    <div style={{ minHeight: "100%", background: "#F7F7F5", color: INK }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Équipe du jour</span>
        <input type="date" value={day} min={min} max={torontoDay()} onChange={(e) => e.target.value && setDay(e.target.value)}
          style={{ marginLeft: "auto", padding: "6px 9px", borderRadius: 8, border: 0, fontSize: 13.5, fontWeight: 700 }} />
        <span onClick={onClose} style={{ cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
      </div>
      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "14px 16px 60px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", background: "#fff", border: `1px solid ${LINE}`, borderRadius: 10, padding: 3, gap: 3 }}>
            {([["staff", `Équipe · ${data?.staff.length ?? "…"}`], ["drivers", `Chauffeurs · ${data?.drivers.length ?? "…"}`]] as const).map(([k, l]) => (
              <span key={k} onClick={() => setTab(k)} style={{ padding: "7px 14px", borderRadius: 8, fontWeight: 800, fontSize: 13.5, cursor: "pointer",
                background: tab === k ? INK : "transparent", color: tab === k ? "#fff" : INK2 }}>{l}</span>))}
          </div>
          <span style={{ fontSize: 12.5, color: INK2 }}>Tous les lots · n&apos;importe quel jour des 3 derniers mois</span>
          <span onClick={copy} style={{ marginLeft: "auto", cursor: "pointer", fontSize: 13, fontWeight: 700, color: INK2, border: `1px solid ${LINE}`, borderRadius: 8, padding: "6px 11px", background: "#fff" }}>
            {copied ? "Copié ✓" : "Copier (tableur)"}</span>
        </div>
        {err && <div style={{ color: "#C62828", fontWeight: 700 }}>{err}</div>}
        {!err && !data && <div style={{ color: FAINT }}>Chargement…</div>}
        {data && (
          <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflowX: "auto" }}>
            {tab === "staff" ? (
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <thead><tr>{["Nom", "Début", "Fin", "Durée", "Actions", "Départs inscrits", "Comptant reçu", "Lots"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>{data.staff.map((s) => (
                  <tr key={s.id}><td style={{ ...td, fontWeight: 700 }}>{s.name}</td><td style={td}>{hm(s.first_at)}</td><td style={td}>{hm(s.last_at)}</td>
                    <td style={td}>{dur(s.first_at, s.last_at)}</td><td style={num}>{s.actions}</td><td style={num}>{s.departures}</td>
                    <td style={num}>{s.cash_cents ? money(s.cash_cents) : "—"}</td><td style={{ ...td, color: INK2 }}>{s.lots ?? ""}</td></tr>))}
                  {data.staff.length === 0 && <tr><td colSpan={8} style={{ ...td, color: FAINT }}>Personne n&apos;a écrit la feuille ce jour-là.</td></tr>}
                </tbody>
              </table>
            ) : (
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <thead><tr>{["Chauffeur", "Arrivé", "Lots", "Départs", "Heures de départ", "Chargement moyen", "Clients", "Payé", "Non payé"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>{data.drivers.map((d) => (
                  <tr key={d.id}><td style={{ ...td, fontWeight: 700 }}>{d.name}</td><td style={td}>{hm(d.first_at)}</td><td style={{ ...td, color: INK2 }}>{d.lots ?? "—"}</td>
                    <td style={num}>{d.departures}</td><td style={{ ...td, color: INK2 }}>{d.departed_at ?? "—"}</td>
                    <td style={num}>{d.avg_load_min != null ? `${d.avg_load_min} min` : "—"}</td><td style={num}>{d.clients}</td>
                    <td style={num}>{money(d.paid_cents)}</td><td style={{ ...num, color: d.owing_cents ? "#B4801F" : INK, fontWeight: d.owing_cents ? 800 : 400 }}>{d.owing_cents ? money(d.owing_cents) : "—"}</td></tr>))}
                  {data.drivers.length === 0 && <tr><td colSpan={9} style={{ ...td, color: FAINT }}>Aucun chauffeur ce jour-là.</td></tr>}
                </tbody>
              </table>
            )}
          </div>)}
      </div>
    </div>
  );
}
