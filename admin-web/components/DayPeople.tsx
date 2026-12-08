"use client";
// « Équipe » — who worked, for the principal admin (Thomas, 2026-12-08). One day (loadq_day_people), or a period
// — 3 / 6 / 12 months, a calendar year, or any from–to range — with totals per person (loadq_period_people).
// Two tabs: staff who wrote the sheet, drivers who worked.
import { Fragment, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#EEF0F3";
type Staff = { id: string; name: string; first_at: string; last_at: string; actions: number; departures: number; lots: string | null; cash_cents: number };
type PStaff = { dow?: number[]; id: string; name: string; days: number; hours: number; actions: number; departures: number; first_day: string; last_day: string; cash_cents: number };
type PDrv = { dow?: number[]; id: string; name: string; days: number; departure_days: number; departures: number; avg_load_min: number | null; clients: number; paid_cents: number; owing_cents: number };
type Mode = "day" | "3" | "6" | "12" | "year" | "range";
type Drv = { id: string; name: string; first_at: string | null; lots: string | null; departures: number; departed_at: string | null;
  avg_load_min: number | null; clients: number; paid_cents: number; owing_cents: number };

const torontoDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const hm = (s: string | null) => (s ? new Date(s).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : "—");
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const dur = (a: string, b: string) => { const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };

export function DayPeople({ onClose }: { onClose: () => void }) {
  const [day, setDay] = useState(torontoDay());
  const [mode, setMode] = useState<Mode>("day");
  const [year, setYear] = useState(new Date().getFullYear());
  const [from, setFrom] = useState(torontoDay(new Date(Date.now() - 30 * 86400_000)));
  const [to, setTo] = useState(torontoDay());
  const [tab, setTab] = useState<"staff" | "drivers">("staff");
  const [data, setData] = useState<{ staff: Staff[]; drivers: Drv[] } | null>(null);
  const [pdata, setPData] = useState<{ staff: PStaff[]; drivers: PDrv[]; from: string; to: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Day-by-day breakdown of one person in a period (2026-12-08) — tap a row.
  const [openId, setOpenId] = useState<string | null>(null);
  // Who works on which weekday (2026-12-08): sort by a weekday's count — 0 = Monday … 6 = Sunday.
  const [sortDow, setSortDow] = useState<number | null>(null);
  const [days, setDays] = useState<Record<string, any[]>>({});
  const today = torontoDay();
  const ago = (months: number) => { const d = new Date(); d.setMonth(d.getMonth() - months); return torontoDay(d); };
  const period: [string, string] | null = mode === "day" ? null
    : mode === "year" ? [`${year}-01-01`, `${year}-12-31` > today ? today : `${year}-12-31`]
    : mode === "range" ? [from, to] : [ago(Number(mode)), today];

  useEffect(() => {
    setErr(null);
    if (!period) {
      setData(null);
      supabase.rpc("loadq_day_people", { p_day: day }).then(({ data: d }) => {
        if (!d?.ok) return setErr(d?.error === "lead_only" ? "Réservé à l'administrateur principal." : "Chargement impossible.");
        setData({ staff: d.staff ?? [], drivers: d.drivers ?? [] });
      });
    } else {
      setPData(null);
      supabase.rpc("loadq_period_people", { p_from: period[0], p_to: period[1] }).then(({ data: d }) => {
        if (!d?.ok) return setErr(d?.error === "lead_only" ? "Réservé à l'administrateur principal." : d?.error === "bad_period" ? "Période invalide." : "Chargement impossible.");
        setPData({ staff: d.staff ?? [], drivers: d.drivers ?? [], from: d.from, to: d.to });
      });
    }
    setOpenId(null); setDays({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, mode, year, from, to]);
  const toggle = async (kind: "staff" | "driver", id: string) => {
    if (openId === id) return setOpenId(null);
    setOpenId(id);
    if (!days[id] && period) {
      const { data: d } = await supabase.rpc("loadq_person_days", { p_kind: kind, p_id: id, p_from: period[0], p_to: period[1] });
      setDays((m) => ({ ...m, [id]: d?.ok ? d.days ?? [] : [] }));
    }
  };
  const DOW = ["L", "M", "M", "J", "V", "S", "D"], DOWF = ["lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis", "dimanches"];
  const byDow = <T extends { dow?: number[] }>(l: T[]) => sortDow == null ? l : [...l].sort((a, b) => (b.dow?.[sortDow] ?? 0) - (a.dow?.[sortDow] ?? 0));
  // a function, not a value: `th` is defined further down (building it here crashed the page, 2026-12-08)
  const dowHead = () => DOW.map((l, i) => (
    <th key={"dow" + i} onClick={(e) => { e.stopPropagation(); setSortDow(sortDow === i ? null : i); }} title={`Trier : qui travaille le plus les ${DOWF[i]}`}
      style={{ ...th, textAlign: "center", cursor: "pointer", color: sortDow === i ? "#fff" : FAINT, background: sortDow === i ? "#FF8A1A" : undefined, padding: "8px 6px" }}>{l}</th>));
  const dowCells = (dow: number[] | undefined, total: number) => (dow ?? [0, 0, 0, 0, 0, 0, 0]).map((n, i) => {
    const max = Math.max(1, ...(dow ?? [1])); const a = n ? 0.18 + 0.82 * (n / max) : 0;
    return <td key={"c" + i} title={`${n} ${DOWF[i]} sur ${total} jours`} style={{ ...td, textAlign: "center", padding: "6px 4px", fontWeight: 800, fontSize: 12.5,
      background: n ? `rgba(255,138,26,${a.toFixed(2)})` : undefined, color: a > 0.6 ? "#fff" : n ? INK : "#C9CED6",
      outline: sortDow === i ? "2px solid #FF8A1A" : undefined }}>{n || "·"}</td>; });
  const dayLbl = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const sub = { ...{ padding: "5px 10px", fontSize: 12.5, borderBottom: `1px solid ${GRID}`, whiteSpace: "nowrap" as const, color: INK2 } };

  // Copy as a spreadsheet (tab-separated), same as the clients list.
  const copy = async () => {
    const rows = period ? (pdata ? (tab === "staff"
      ? [["Nom", "Jours", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim", "Heures", "Actions", "Départs inscrits", "Comptant reçu", "Premier jour", "Dernier jour"],
         ...byDow(pdata.staff).map((s) => [s.name, s.days, ...(s.dow ?? []), s.hours, s.actions, s.departures, money(s.cash_cents), s.first_day, s.last_day])]
      : [["Chauffeur", "Jours sur une file", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim", "Jours avec départ", "Départs", "Chargement moyen (min)", "Clients", "Payé", "Non payé"],
         ...byDow(pdata.drivers).map((d) => [d.name, d.days, ...(d.dow ?? []), d.departure_days, d.departures, d.avg_load_min ?? "", d.clients, money(d.paid_cents), money(d.owing_cents)])]) : null)
      : !data ? null : tab === "staff"
      ? [["Nom", "Début", "Fin", "Durée", "Actions", "Départs inscrits", "Comptant reçu", "Lots"],
         ...data.staff.map((s) => [s.name, hm(s.first_at), hm(s.last_at), dur(s.first_at, s.last_at), s.actions, s.departures, money(s.cash_cents), s.lots ?? ""])]
      : [["Chauffeur", "Arrivé", "Lots", "Départs", "Heures de départ", "Chargement moyen (min)", "Clients", "Payé", "Non payé"],
         ...data.drivers.map((d) => [d.name, hm(d.first_at), d.lots ?? "", d.departures, d.departed_at ?? "", d.avg_load_min ?? "", d.clients, money(d.paid_cents), money(d.owing_cents)])];
    if (!rows) return;
    await navigator.clipboard?.writeText(rows.map((r) => r.join("\t")).join("\n"));
    setCopied(true); setTimeout(() => setCopied(false), 2500);
  };

  const dateIn = { padding: "6px 9px", borderRadius: 8, border: 0, fontSize: 13.5, fontWeight: 700 } as const;
  const th = { textAlign: "left", padding: "8px 10px", fontSize: 11.5, fontWeight: 800, color: FAINT, borderBottom: `1px solid ${LINE}`, whiteSpace: "nowrap" } as const;
  const td = { padding: "8px 10px", fontSize: 13.5, borderBottom: `1px solid ${GRID}`, whiteSpace: "nowrap" } as const;
  const num = { ...td, textAlign: "right" } as const;

  return (
    <div style={{ minHeight: "100%", background: "#F7F7F5", color: INK }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Équipe</span>
        <div style={{ marginLeft: "auto", display: "flex", background: "rgba(255,255,255,.08)", borderRadius: 10, padding: 3, gap: 3, flexWrap: "wrap" }}>
          {([["day", "Jour"], ["3", "3 mois"], ["6", "6 mois"], ["12", "12 mois"], ["year", "Année"], ["range", "Période"]] as [Mode, string][]).map(([k, l]) => (
            <span key={k} onClick={() => setMode(k)} style={{ padding: "6px 10px", borderRadius: 8, fontWeight: 800, fontSize: 13, cursor: "pointer",
              background: mode === k ? "#fff" : "transparent", color: mode === k ? INK : "#C9CED6" }}>{l}</span>))}
        </div>
        {mode === "day" && <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} style={dateIn} />}
        {mode === "year" && <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={dateIn}>
          {Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - i).map((y) => <option key={y} value={y}>{y}</option>)}</select>}
        {mode === "range" && <>
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} style={dateIn} />
          <span style={{ color: "#C9CED6" }}>→</span>
          <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} style={dateIn} /></>}
        <span onClick={onClose} style={{ cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
      </div>
      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "14px 16px 60px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", background: "#fff", border: `1px solid ${LINE}`, borderRadius: 10, padding: 3, gap: 3 }}>
            {([["staff", `Équipe · ${(period ? pdata : data)?.staff.length ?? "…"}`], ["drivers", `Chauffeurs · ${(period ? pdata : data)?.drivers.length ?? "…"}`]] as const).map(([k, l]) => (
              <span key={k} onClick={() => setTab(k)} style={{ padding: "7px 14px", borderRadius: 8, fontWeight: 800, fontSize: 13.5, cursor: "pointer",
                background: tab === k ? INK : "transparent", color: tab === k ? "#fff" : INK2 }}>{l}</span>))}
          </div>
          <span style={{ fontSize: 12.5, color: INK2 }}>Tous les lots · {period ? `du ${period[0]} au ${period[1]} — un total par personne ; touchez une ligne pour le détail par jour, une lettre (L M M J V S D) pour trier par jour de la semaine` : "un jour"}</span>
          <span onClick={copy} style={{ marginLeft: "auto", cursor: "pointer", fontSize: 13, fontWeight: 700, color: INK2, border: `1px solid ${LINE}`, borderRadius: 8, padding: "6px 11px", background: "#fff" }}>
            {copied ? "Copié ✓" : "Copier (tableur)"}</span>
        </div>
        {err && <div style={{ color: "#C62828", fontWeight: 700 }}>{err}</div>}
        {!err && (period ? !pdata : !data) && <div style={{ color: FAINT }}>Chargement…</div>}
        {period && pdata && (
          <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflowX: "auto" }}>
            {tab === "staff" ? (
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <thead><tr><th style={th}>Nom</th><th style={th}>Jours</th>{dowHead()}{["Heures", "Actions", "Départs inscrits", "Comptant reçu", "Premier jour", "Dernier jour"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>{byDow(pdata.staff).map((s) => (<Fragment key={s.id}>
                  <tr onClick={() => toggle("staff", s.id)} style={{ cursor: "pointer", background: openId === s.id ? "#FFF6EC" : undefined }}>
                    <td style={{ ...td, fontWeight: 700 }}>{openId === s.id ? "▾" : "▸"} {s.name}</td><td style={num}>{s.days}</td>{dowCells(s.dow, s.days)}<td style={num}>{s.hours} h</td>
                    <td style={num}>{s.actions}</td><td style={num}>{s.departures}</td><td style={num}>{s.cash_cents ? money(s.cash_cents) : "—"}</td>
                    <td style={{ ...td, color: INK2 }}>{s.first_day}</td><td style={{ ...td, color: INK2 }}>{s.last_day}</td></tr>
                  {openId === s.id && (days[s.id] ?? null) === null && <tr><td colSpan={15} style={{ ...sub, paddingLeft: 28 }}>Chargement…</td></tr>}
                  {openId === s.id && (days[s.id] ?? []).map((d: any) => (
                    <tr key={d.day} style={{ background: "#FBFAF7" }}>
                      <td style={{ ...sub, paddingLeft: 28 }}>{dayLbl(d.day)}</td><td colSpan={8} style={sub}>{hm(d.first_at)} → {hm(d.last_at)}</td><td style={{ ...sub, textAlign: "right" }}>{d.hours} h</td>
                      <td style={{ ...sub, textAlign: "right" }}>{d.actions}</td><td style={{ ...sub, textAlign: "right" }}>{d.departures}</td>
                      <td style={{ ...sub, textAlign: "right" }}>{d.cash_cents ? money(d.cash_cents) : "—"}</td><td colSpan={2} style={sub}>{d.lots ?? ""}</td></tr>))}
                </Fragment>))}
                  {pdata.staff.length === 0 && <tr><td colSpan={15} style={{ ...td, color: FAINT }}>Personne sur cette période.</td></tr>}</tbody>
              </table>
            ) : (
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <thead><tr><th style={th}>Chauffeur</th><th style={th}>Jours sur une file</th>{dowHead()}{["Jours avec départ", "Départs", "Chargement moyen", "Clients", "Payé", "Non payé"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>{byDow(pdata.drivers).map((d) => (<Fragment key={d.id}>
                  <tr onClick={() => toggle("driver", d.id)} style={{ cursor: "pointer", background: openId === d.id ? "#FFF6EC" : undefined }}>
                    <td style={{ ...td, fontWeight: 700 }}>{openId === d.id ? "▾" : "▸"} {d.name}</td><td style={num}>{d.days}</td>{dowCells(d.dow, d.days)}<td style={{ ...num, fontWeight: 800 }}>{d.departure_days}</td>
                    <td style={num}>{d.departures}</td><td style={num}>{d.avg_load_min != null ? `${d.avg_load_min} min` : "—"}</td><td style={num}>{d.clients}</td>
                    <td style={num}>{money(d.paid_cents)}</td><td style={{ ...num, color: d.owing_cents ? "#B4801F" : INK }}>{d.owing_cents ? money(d.owing_cents) : "—"}</td></tr>
                  {openId === d.id && (days[d.id] ?? null) === null && <tr><td colSpan={15} style={{ ...sub, paddingLeft: 28 }}>Chargement…</td></tr>}
                  {openId === d.id && (days[d.id] ?? []).map((x: any) => (
                    <tr key={x.day} style={{ background: "#FBFAF7" }}>
                      <td style={{ ...sub, paddingLeft: 28 }}>{dayLbl(x.day)}</td><td colSpan={9} style={sub}>{x.lots ?? "—"} · arrivé {hm(x.first_at)}</td>
                      <td style={{ ...sub, textAlign: "right" }}>{x.departures}{x.departed_at ? ` (${x.departed_at})` : ""}</td>
                      <td style={{ ...sub, textAlign: "right" }}>{x.avg_load_min != null ? `${x.avg_load_min} min` : "—"}</td><td style={{ ...sub, textAlign: "right" }}>{x.clients}</td>
                      <td style={{ ...sub, textAlign: "right" }}>{money(x.paid_cents)}</td><td style={{ ...sub, textAlign: "right", color: x.owing_cents ? "#B4801F" : INK2 }}>{x.owing_cents ? money(x.owing_cents) : "—"}</td></tr>))}
                </Fragment>))}
                  {pdata.drivers.length === 0 && <tr><td colSpan={15} style={{ ...td, color: FAINT }}>Aucun chauffeur sur cette période.</td></tr>}</tbody>
              </table>)}
          </div>)}
        {!period && data && (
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
