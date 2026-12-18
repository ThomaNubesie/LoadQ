"use client";
// Clients (2026-12-01) — principal admin only: everyone registered as a passenger on the TABLET,
// one line per person (by phone), for future promotions. Shows trips, receipt sent and whether
// they clicked the app link in it, and "contactable until" (last paid trip + 2 years — CASL
// implied consent). Data: loadq_lead_clients (lead_admin_id only).
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";
import { Contact } from "@/components/Contact";
import { CustomerProfile } from "@/components/CustomerProfile";

type Ride = { at: string; driver: string | null; zone: string | null; destination: string | null };
type Client = { last_driver?: string | null; rides?: Ride[] | null; person: string; name: string | null; phone: string | null; email: string | null; first_trip: string; last_trip: string;
  trips: number; seats: number; paid_seats: number; paid_cents: number; routes: string | null; receipts: number; clicks: number;
  first_click: string | null; installed_at: string | null; contactable_until: string | null };

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GREEN = "#1F8A4C", ORANGE = "#FF8A1A";
const fmtPhone = (p: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? ""; };
const dte = (s: string | null) => s ? new Date(s.length === 10 ? s + "T12:00:00" : s).toLocaleDateString("fr-CA", { day: "numeric", month: "short", year: "numeric" }) : "—";
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };

export function ClientsView({ onClose }: { onClose?: () => void }) {
  const [state, setState] = useState<"loading" | "ready" | "lead_only" | "signin" | "error">("loading");
  const [rows, setRows] = useState<Client[]>([]);
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState(false);
  const [profileId, setProfileId] = useState<string | null | undefined>(undefined);   // undefined = closed, null = new client

  const load = async (qq: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return setState("signin");
    const { data } = await supabase.rpc("loadq_lead_clients", { p_q: qq || null });
    if (!data?.ok) return setState(data?.error === "lead_only" ? "lead_only" : "error");
    setRows(data.clients ?? []); setState("ready");
  };
  useEffect(() => { load(""); }, []);
  useEffect(() => { if (state === "loading") return; const t = setTimeout(() => load(q), 350); return () => clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q]);

  // Copy as a spreadsheet (tab-separated): paste straight into Numbers / Excel / Google Sheets.
  const copy = async () => {
    const head = ["Nom", "Téléphone", "Courriel", "Premier voyage", "Dernier voyage", "Dernier chauffeur", "Voyages", "Payé", "Reçus", "Clics", "App installée", "Contactable jusqu'au"];
    const lines = rows.map((c) => [c.name ?? "", fmtPhone(c.phone), c.email ?? "", dte(c.first_trip), dte(c.last_trip), c.last_driver ?? "", c.trips,
      money(c.paid_cents), c.receipts, c.clicks, c.installed_at ? dte(c.installed_at) : "", c.contactable_until ?? ""].join("\t"));
    const text = [head.join("\t"), ...lines].join("\n");
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* ignore */ }
  };

  const clicked = rows.filter((c) => c.clicks > 0).length;
  const withReceipt = rows.filter((c) => c.receipts > 0).length;
  const installed = rows.filter((c) => c.installed_at).length;

  return (
    <div style={{ minHeight: onClose ? "100%" : "100vh", background: "#F7F7F5", color: INK }}>
      {profileId !== undefined && <CustomerProfile id={profileId} onClose={() => setProfileId(undefined)} onSaved={(id) => { setProfileId(id); load(q); }} />}
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Clients</span>
        {onClose
          ? <span onClick={onClose} style={{ marginLeft: "auto", cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Profil</span>
          : <Link href="/sheet/me" style={{ marginLeft: "auto", textDecoration: "none", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Profil</Link>}
      </div>
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "16px 16px 60px" }}>
        {state === "signin" && <div>Connectez-vous depuis la <Link href="/sheet">feuille du jour</Link>.</div>}
        {state === "lead_only" && <div style={{ color: "#B4231A", fontWeight: 700 }}>Réservé à l&apos;administrateur principal.</div>}
        {state === "error" && <div style={{ color: "#B4231A", fontWeight: 700 }}>Chargement impossible — réessayez.</div>}
        {state !== "signin" && state !== "lead_only" && (<>
          <div style={{ fontSize: 13.5, color: INK2, marginBottom: 10 }}>
            Passagers inscrits sur la tablette, pour les promotions. « Contactable jusqu&apos;au » = dernier voyage payé + 2 ans.
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <input id="cl-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher : nom, téléphone, courriel"
              style={{ flex: "1 1 240px", minWidth: 0, padding: "10px 12px", fontSize: 15, borderRadius: 10, border: `1.5px solid ${LINE}`, background: "#fff" }} />
            <button onClick={copy} disabled={!rows.length} style={{ padding: "10px 14px", borderRadius: 10, border: 0, background: ORANGE, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
              {copied ? "Copié ✓" : "Copier la liste"}</button>
            <button onClick={() => setProfileId(null)} style={{ padding: "10px 14px", borderRadius: 10, border: `1.5px solid ${LINE}`, background: "#fff", color: INK, fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
              + Nouveau client</button>
          </div>
          {state === "ready" && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              {[["Clients", rows.length], ["Reçu envoyé", withReceipt], ["Ont cliqué le lien", clicked], ["App installée", installed]].map(([k, v]) => (
                <div key={k as string} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, padding: "9px 14px", minWidth: 110 }}>
                  <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{v}</div>
                  <div style={{ fontSize: 12, color: INK2, fontWeight: 700 }}>{k}</div>
                </div>))}
            </div>)}
          {state === "loading" && <div style={{ color: FAINT }}>Chargement…</div>}
          {state === "ready" && rows.length === 0 && <div style={{ color: FAINT }}>Aucun client trouvé.</div>}
          <div style={{ display: "grid", gap: 8 }}>
            {rows.map((c) => (
              <div key={c.person} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, padding: "10px 14px", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <div onClick={async () => {
                      const d = (c.phone ?? "").replace(/\D/g, "").slice(-10);
                      const { data } = await supabase.rpc("loadq_customer_search", { p_q: d.length === 10 ? d : (c.name ?? ""), p_limit: 1 });
                      if (Array.isArray(data) && data[0]) setProfileId(data[0].id);
                    }} title="Profil du client" style={{ fontWeight: 800, fontSize: 15, cursor: "pointer", textDecoration: "underline", textDecorationColor: LINE, textUnderlineOffset: 3 }}>{c.name ?? "—"}</div>
                  <div style={{ fontSize: 13.5, color: INK2 }}>{c.phone || c.email ? <Contact phone={c.phone} email={c.email} size={13} /> : "pas de téléphone"}</div>
                  <div style={{ fontSize: 12.5, color: FAINT, marginTop: 2 }}>
                    {(c.routes ?? "").replace(/→ (\w+)/g, (_m, d) => `→ ${DEST[d] ?? d}`)}
                  </div>
                  {/* Which driver carried the client (2026-12-08) — newest trip first */}
                  {(c.rides ?? []).length > 0 && (
                    <div style={{ fontSize: 13, color: INK, marginTop: 4, display: "grid", gap: 2 }}>
                      {(c.rides ?? []).slice(0, 5).map((r, i) => (
                        <div key={i}><span style={{ color: FAINT }}>{dte(r.at)} · </span>
                          Chauffeur : <b>{r.driver ?? "—"}</b>
                          <span style={{ color: FAINT }}> · {r.zone ?? "?"} → {DEST[r.destination ?? ""] ?? r.destination ?? "?"}</span></div>))}
                      {(c.rides ?? []).length > 5 && <div style={{ color: FAINT }}>+ {(c.rides ?? []).length - 5} autre(s) voyage(s)</div>}
                    </div>)}
                </div>
                <div style={{ fontSize: 12.5, color: INK2, textAlign: "right", flex: "0 0 auto" }}>
                  <div><b style={{ color: INK }}>{c.trips}</b> voyage{c.trips > 1 ? "s" : ""} · {money(c.paid_cents)}</div>
                  <div>{dte(c.first_trip)}{c.last_trip !== c.first_trip ? ` → ${dte(c.last_trip)}` : ""}</div>
                  <div style={{ marginTop: 3 }}>
                    {c.receipts ? (c.clicks
                      ? <span style={{ color: GREEN, fontWeight: 800 }}>Lien cliqué ×{c.clicks}</span>
                      : <span style={{ color: FAINT, fontWeight: 700 }}>Reçu envoyé · pas cliqué</span>)
                      // why there is no receipt (2026-12-18): no trip yet / not paid yet / paid but none sent
                      : !c.trips ? <span style={{ color: FAINT }}>Aucun voyage</span>
                      : !c.paid_seats ? <span style={{ color: FAINT }}>Non payé — reçu après paiement</span>
                      : <span style={{ color: "#B3261E", fontWeight: 700 }}>Payé · aucun reçu</span>}
                    {c.installed_at && <span style={{ marginLeft: 8, color: "#fff", background: GREEN, borderRadius: 6, padding: "1.5px 7px", fontWeight: 800 }}>App installée ✓</span>}
                  </div>
                  <div style={{ color: c.contactable_until ? INK2 : FAINT }}>Contactable : {c.contactable_until ? `jusqu'au ${dte(c.contactable_until)}` : "aucun voyage payé"}</div>
                </div>
              </div>
            ))}
          </div>
        </>)}
      </div>
    </div>
  );
}
