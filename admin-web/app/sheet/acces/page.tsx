"use client";
// 2026-12-26 (Thomas): drivers pay $100 + tax a month — Interac, cash to a designated writer, or card link.
// This page: every driver's state, « Comptant reçu » for designated writers, and (principal admin) who may take cash.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { ask, AskHost } from "@/components/Ask";

type Row = { driver_id: string; name: string | null; driver_number: string; phone: string | null; state: string;
  paid_until: string; suspends_on: string | null; reference: string | null };
type Board = { enforced: boolean; enforce_from: string | null; total_cents: number; can_take_cash: boolean; is_lead: boolean; drivers: Row[] };
type Person = { driver_id: string; name: string | null; collects: boolean };

const STATE: Record<string, { label: string; bg: string; fg: string }> = {
  suspended: { label: "SUSPENDU", bg: "#C62828", fg: "#fff" },
  grace:     { label: "EN RETARD", bg: "#FF8A1A", fg: "#20140A" },
  due_soon:  { label: "À RENOUVELER", bg: "#FFE3C2", fg: "#7A3B00" },
  active:    { label: "PAYÉ", bg: "#DFF3E8", fg: "#1F7A4D" },
  waived:    { label: "EXEMPTÉ", bg: "#E8EAF0", fg: "#3A4150" },
};
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const day = (d: string | null) => d ? new Date(d + "T12:00:00").toLocaleDateString("fr-CA", { day: "numeric", month: "short", year: "numeric" }) : "—";

export default function AccesPage() {
  const [b, setB] = useState<Board | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<string>("todo");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [showPeople, setShowPeople] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("loadq_membership_board");
    if (error) return setErr(error.message.includes("forbidden") ? "Réservé aux écrivains et administrateurs." : error.message);
    setB(data as Board);
  }, []);
  useEffect(() => { load(); }, [load]);

  const loadPeople = async () => {
    const { data } = await supabase.rpc("loadq_cash_collectors_list");
    if (data?.ok) setPeople(data.people);
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    b?.drivers.forEach((r) => { c[r.state] = (c[r.state] ?? 0) + 1; });
    return c;
  }, [b]);

  const rows = useMemo(() => {
    if (!b) return [];
    const s = q.trim().toLowerCase();
    return b.drivers.filter((r) => {
      if (s) return (r.name ?? "").toLowerCase().includes(s) || r.driver_number.toLowerCase().includes(s.replace(/^#/, ""))
        || (r.phone ?? "").includes(s.replace(/\D/g, "") || "§") || (r.reference ?? "").toLowerCase().includes(s);
      if (filter === "todo") return r.state !== "active" && r.state !== "waived";
      return filter === "all" || r.state === filter;
    });
  }, [b, q, filter]);

  const cash = async (r: Row) => {
    if (!b) return;
    const ok = await ask.confirm(`Comptant reçu de ${r.name ?? r.driver_number} : ${money(b.total_cents)} ?\n\nUn mois d'accès est ajouté et un reçu est envoyé au chauffeur.`, { ok: "Oui, reçu" });
    if (!ok) return;
    setBusy(r.driver_id); setMsg(null);
    const { data, error } = await supabase.rpc("loadq_record_membership_payment", { p_driver: r.driver_id, p_method: "cash" });
    setBusy(null);
    if (error || !data?.ok) return setMsg({ ok: false, t: data?.detail ?? error?.message ?? data?.error ?? "Refusé." });
    setMsg({ ok: true, t: `${r.name ?? r.driver_number} : ${money(data.amount_cents)} comptant — actif jusqu'au ${day(data.valid_until)}.` });
    load();
  };

  const waive = async (r: Row) => {
    const reason = await ask.prompt(`Exempter ${r.name ?? r.driver_number} du paiement ? Raison :`);
    if (!reason) return;
    const { data, error } = await supabase.rpc("loadq_waive_membership", { p_driver: r.driver_id, p_reason: reason });
    if (error || !data?.ok) return setMsg({ ok: false, t: error?.message ?? "Raison requise (3 caractères min.)." });
    setMsg({ ok: true, t: `${r.name ?? r.driver_number} exempté.` }); load();
  };

  const toggleCollector = async (p: Person) => {
    const { data } = await supabase.rpc("loadq_cash_collector_set", { p_driver: p.driver_id, p_on: !p.collects });
    if (data?.ok) { loadPeople(); load(); }
  };

  if (err) return <div style={{ padding: 24, fontFamily: "system-ui" }}>{err} <Link href="/sheet">Retour</Link></div>;

  return (
    <div style={{ background: "#F3F1EC", minHeight: "100vh", padding: 12, fontFamily: "-apple-system,Inter,Segoe UI,Roboto,sans-serif", color: "#15171C" }}>
      <AskHost />
      <div style={{ maxWidth: 1000, margin: "0 auto", background: "#fff", borderRadius: 14, overflow: "hidden", boxShadow: "0 8px 30px rgba(0,0,0,.10)" }}>
        <div style={{ background: "#15171C", color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Link href="/sheet" style={{ color: "#fff", textDecoration: "none", fontWeight: 800, fontSize: 15, padding: "8px 12px", borderRadius: 9, background: "rgba(255,255,255,.1)" }}>← Feuille</Link>
          <div style={{ fontSize: 19, fontWeight: 900, flex: 1 }}>Abonnements chauffeurs</div>
          {b && <div style={{ fontSize: 14, color: "#C9CCD4" }}>{money(b.total_cents)} / mois (100 $ + taxes)</div>}
        </div>

        {!b ? <div style={{ padding: 24 }}>Chargement…</div> : (
          <div style={{ padding: 16 }}>
            <div style={{ background: b.enforced ? "#FDECEA" : "#FFF4E6", border: "1px solid " + (b.enforced ? "#F5C6C2" : "#FFD3A3"), borderRadius: 10, padding: "10px 12px", fontSize: 13.5, marginBottom: 14 }}>
              {b.enforced
                ? "Suspension EN VIGUEUR : un chauffeur suspendu ne peut être ajouté à aucune file (seul l'administrateur principal peut passer outre)."
                : `La suspension commence automatiquement le ${day(b.enforce_from)}. D'ici là, personne n'est bloqué.`}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
              {[["todo", "À suivre", (counts.suspended ?? 0) + (counts.grace ?? 0) + (counts.due_soon ?? 0)],
                ["suspended", "Suspendus", counts.suspended ?? 0], ["grace", "En retard", counts.grace ?? 0],
                ["due_soon", "À renouveler", counts.due_soon ?? 0], ["active", "Payés", counts.active ?? 0],
                ["all", "Tous", b.drivers.length]].map(([k, l, n]) => (
                <button key={k as string} onClick={() => { setFilter(k as string); setQ(""); }}
                  style={{ minHeight: 44, padding: "0 14px", borderRadius: 10, border: "1.5px solid " + (filter === k && !q ? "#15171C" : "#E0E6F0"),
                    background: filter === k && !q ? "#15171C" : "#fff", color: filter === k && !q ? "#fff" : "#15171C", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
                  {l} · {n as number}
                </button>))}
            </div>

            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher : nom, numéro, téléphone ou référence LQ-A…"
              style={{ width: "100%", boxSizing: "border-box", padding: "12px 13px", fontSize: 16, borderRadius: 10, border: "1.5px solid #CBD2DC", marginBottom: 12 }} />

            {msg && <div style={{ background: msg.ok ? "#EAF7F0" : "#FDECEA", border: "1px solid " + (msg.ok ? "#9FD9BE" : "#F5C6C2"), color: msg.ok ? "#1F7A4D" : "#B4231A",
              borderRadius: 10, padding: "10px 12px", fontSize: 14, fontWeight: 700, marginBottom: 12 }}>{msg.ok ? "✓ " : ""}{msg.t}</div>}

            {!b.can_take_cash && <div style={{ fontSize: 13, color: "#5A6273", marginBottom: 10 }}>Vous n'êtes pas désigné pour recevoir le comptant. Demandez à l'administrateur principal.</div>}

            <div style={{ border: "1px solid #E7E0D3", borderRadius: 12, overflow: "hidden" }}>
              {rows.length === 0 && <div style={{ padding: 18, color: "#5A6273" }}>Aucun chauffeur.</div>}
              {rows.slice(0, 200).map((r) => {
                const st = STATE[r.state] ?? STATE.active;
                return (
                  <div key={r.driver_id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderTop: "1px solid #EFEAE0", flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 15.5 }}>{r.name ?? "—"} <span style={{ color: "#98A0AE", fontWeight: 600, fontSize: 12.5 }}>#{r.driver_number}</span></div>
                      <div style={{ fontSize: 13, color: "#5A6273", marginTop: 2 }}>
                        Payé jusqu'au {day(r.paid_until)}
                        {r.state !== "active" && r.state !== "waived" && r.suspends_on && <> · suspendu le {day(r.suspends_on)}</>}
                        {r.reference && <> · réf. <b style={{ fontFamily: "ui-monospace,Menlo,monospace" }}>{r.reference}</b></>}
                      </div>
                    </div>
                    <span style={{ background: st.bg, color: st.fg, fontSize: 11.5, fontWeight: 900, letterSpacing: ".04em", borderRadius: 7, padding: "4px 8px" }}>{st.label}</span>
                    {b.can_take_cash && r.state !== "waived" && (
                      <button onClick={() => cash(r)} disabled={busy === r.driver_id}
                        style={{ minHeight: 44, padding: "0 14px", borderRadius: 10, border: 0, background: "#FF6B00", color: "#20140A", fontWeight: 900, fontSize: 14, cursor: "pointer", opacity: busy === r.driver_id ? .5 : 1 }}>
                        Comptant reçu · {money(b.total_cents)}
                      </button>)}
                    {b.is_lead && r.state !== "waived" && (
                      <button onClick={() => waive(r)} style={{ minHeight: 44, padding: "0 12px", borderRadius: 10, border: "1.5px solid #CBD2DC", background: "#fff", color: "#3A4150", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                        Exempter
                      </button>)}
                  </div>);
              })}
            </div>

            {b.is_lead && (
              <div style={{ marginTop: 18 }}>
                <button onClick={() => { setShowPeople(!showPeople); if (!people) loadPeople(); }}
                  style={{ minHeight: 44, padding: "0 14px", borderRadius: 10, border: "1.5px solid #15171C", background: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
                  {showPeople ? "Fermer" : "Qui peut recevoir le comptant ?"}
                </button>
                {showPeople && (
                  <div style={{ marginTop: 10, border: "1px solid #E7E0D3", borderRadius: 12, overflow: "hidden" }}>
                    {!people ? <div style={{ padding: 14 }}>Chargement…</div> : people.map((p) => (
                      <label key={p.driver_id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderTop: "1px solid #EFEAE0", minHeight: 44, cursor: "pointer" }}>
                        <input type="checkbox" checked={p.collects} onChange={() => toggleCollector(p)} style={{ width: 22, height: 22, accentColor: "#FF6B00" }} />
                        <span style={{ fontWeight: 700 }}>{p.name ?? p.driver_id.slice(0, 8)}</span>
                        {p.collects && <span style={{ fontSize: 12, color: "#1F7A4D", fontWeight: 800 }}>reçoit le comptant</span>}
                      </label>))}
                  </div>)}
              </div>)}
          </div>)}
      </div>
    </div>
  );
}
