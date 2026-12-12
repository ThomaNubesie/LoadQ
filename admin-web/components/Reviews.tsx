"use client";
// « Avis » — clients' reviews and stars for each driver (Thomas, 2026-12-10). Principal admin / admins.
// List of drivers (average, count, 5→1 star bars), tap one for his reviews. Data: loadq_driver_reviews.
// DriverReviews (bottom) is the same list for one driver, used in the driver profile.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#F0F1F3", STAR = "#F5A623";
type Row = { driver_id: string; name: string; reviews: number; avg_stars: number; by_star: number[]; with_comment: number; last_at: string };
type Rev = { at: string; stars: number; tags: string[] | null; comment: string | null; client: string | null; trip: string | null; route: string | null };
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
// Quick words in French (2026-12-11): 4–5 stars positive, 1–3 stars what went wrong.
const TAG: Record<string, string> = { on_time: "À l’heure", safe_driving: "Conduite prudente", friendly: "Aimable", clean_car: "Voiture propre", good_music: "Bonne musique",
  late: "En retard", unsafe_driving: "Conduite dangereuse", rude: "Impoli", dirty_car: "Voiture sale", crowded: "Trop serré", wrong_dropoff: "Mauvais endroit de dépôt" };
const when = (s: string) => new Date(s).toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

export const Stars = ({ n, size = 15 }: { n: number; size?: number }) => (
  <span style={{ color: STAR, fontSize: size, letterSpacing: 1 }} title={`${n} / 5`}>
    {"★".repeat(Math.round(n))}<span style={{ color: "#E3E6EB" }}>{"★".repeat(5 - Math.round(n))}</span></span>);

export function ReviewList({ reviews }: { reviews: Rev[] }) {
  if (!reviews.length) return <div style={{ fontSize: 13.5, color: FAINT }}>Aucun avis encore.</div>;
  return (<>{reviews.map((r, i) => (
    <div key={i} style={r.stars <= 2
      ? { padding: "9px 10px", margin: "6px 0", border: "1.5px solid #C62828", borderRadius: 10, background: "#FDF4F1" }
      : { padding: "9px 0", borderBottom: `1px solid ${GRID}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Stars n={r.stars} /><b style={{ fontSize: 13.5 }}>{r.client ?? "Client"}</b>
        {r.stars <= 2 && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: "#C62828", borderRadius: 5, padding: "2px 7px" }}>NÉGATIF</span>}
        {(r as any).driver && <span style={{ fontSize: 12.5, color: INK2 }}>· chauffeur <b>{(r as any).driver}</b></span>}
        <span style={{ fontSize: 12.5, color: FAINT }}>{when(r.at)}{r.trip ? ` · ${r.trip}` : ""}{r.route ? ` · ${r.route.replace(/→ (\w+)$/, (_m, d) => `→ ${DEST[d] ?? d}`)}` : ""}</span>
      </div>
      {r.comment && <div style={{ fontSize: 14, marginTop: 4, whiteSpace: "pre-wrap" }}>« {r.comment} »</div>}
      {r.tags && r.tags.length > 0 && <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 5 }}>
        {r.tags.map((t) => <span key={t} style={{ fontSize: 11.5, fontWeight: 700, color: INK2, background: GRID, borderRadius: 6, padding: "2px 7px" }}>{TAG[t] ?? t}</span>)}</div>}
    </div>))}</>);
}

// For one driver — in his profile.
export function DriverReviews({ driverId }: { driverId: string }) {
  const [revs, setRevs] = useState<Rev[] | null>(null);
  useEffect(() => { supabase.rpc("loadq_driver_reviews", { p_driver: driverId }).then(({ data }) => setRevs(data?.ok ? data.reviews ?? [] : null)); }, [driverId]);
  if (revs === null) return null;   // not allowed or loading
  const avg = revs.length ? revs.reduce((n, r) => n + r.stars, 0) / revs.length : 0;
  return (
    <div style={{ marginTop: 18, border: "1.5px solid #D5DAE1", borderRadius: 12, padding: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: INK, letterSpacing: .4, flex: 1 }}>AVIS DES CLIENTS</div>
        {revs.length > 0 && <><Stars n={avg} /><b>{avg.toFixed(1)}</b><span style={{ color: FAINT, fontSize: 12.5 }}>· {revs.length} avis</span></>}
      </div>
      <div style={{ marginTop: 6 }}><ReviewList reviews={revs.slice(0, 20)} /></div>
    </div>);
}

export function ReviewsPage({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [revs, setRevs] = useState<Record<string, Rev[]>>({});
  const [neg, setNeg] = useState<Rev[]>([]);
  useEffect(() => {
    supabase.rpc("loadq_driver_reviews", { p_driver: null }).then(({ data }) => {
      if (!data?.ok) return setErr(data?.error === "lead_only" ? "Réservé à l'administrateur principal." : "Chargement impossible.");
      setRows(data.drivers ?? []); setNeg(data.negative ?? []);
      supabase.rpc("loadq_reviews_mark_seen");   // the red counter on « Avis » goes back to 0
    });
  }, []);
  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (!revs[id]) {
      const { data } = await supabase.rpc("loadq_driver_reviews", { p_driver: id });
      setRevs((m) => ({ ...m, [id]: data?.ok ? data.reviews ?? [] : [] }));
    }
  };
  const total = (rows ?? []).reduce((n, r) => n + r.reviews, 0);
  return (
    <div style={{ minHeight: "100%", background: "#F7F7F5", color: INK }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} /><span style={{ fontWeight: 800 }}>Avis des clients</span>
        <span style={{ color: "#C9CED6", fontSize: 13 }}>{rows ? `${total} avis · ${rows.length} chauffeur${rows.length > 1 ? "s" : ""}` : ""}</span>
        <span onClick={onClose} style={{ marginLeft: "auto", cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
      </div>
      <div style={{ maxWidth: 820, margin: "0 auto", padding: "14px 16px 60px" }}>
        {err && <div style={{ color: "#C62828", fontWeight: 700 }}>{err}</div>}
        {!err && !rows && <div style={{ color: FAINT }}>Chargement…</div>}
        {neg.length > 0 && (
          <div style={{ background: "#fff", border: "1.5px solid #C62828", borderRadius: 12, padding: "10px 14px", marginBottom: 14 }}>
            <div style={{ fontWeight: 800, color: "#C62828", fontSize: 14 }}>Avis négatifs (1–2 étoiles) · {neg.length}</div>
            <ReviewList reviews={neg} />
          </div>)}
        {rows && rows.length === 0 && <div style={{ color: FAINT }}>Aucun client n&apos;a encore noté de chauffeur.</div>}
        {rows && rows.map((r) => {
          const max = Math.max(1, ...r.by_star);
          return (
            <div key={r.driver_id} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, marginBottom: 10 }}>
              <div onClick={() => toggle(r.driver_id)} style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 14px", cursor: "pointer", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15.5 }}>{open === r.driver_id ? "▾" : "▸"} {r.name}</div>
                  <div style={{ fontSize: 12.5, color: FAINT, marginTop: 2 }}>{r.reviews} avis{r.with_comment ? ` · ${r.with_comment} avec commentaire` : ""} · dernier le {when(r.last_at)}</div>
                </div>
                <div style={{ textAlign: "center" }}><div style={{ fontSize: 24, fontWeight: 900 }}>{Number(r.avg_stars).toFixed(1)}</div><Stars n={Number(r.avg_stars)} size={13} /></div>
                <div style={{ display: "grid", gap: 2, width: 150 }}>
                  {[5, 4, 3, 2, 1].map((s) => (
                    <div key={s} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: INK2 }}>
                      <span style={{ width: 10 }}>{s}</span>
                      <div style={{ flex: 1, height: 7, background: GRID, borderRadius: 4 }}>
                        <div style={{ width: `${(r.by_star[s - 1] / max) * 100}%`, height: "100%", background: STAR, borderRadius: 4 }} /></div>
                      <span style={{ width: 16, textAlign: "right" }}>{r.by_star[s - 1]}</span>
                    </div>))}
                </div>
              </div>
              {open === r.driver_id && <div style={{ padding: "0 14px 10px", borderTop: `1px solid ${GRID}` }}>
                {revs[r.driver_id] ? <ReviewList reviews={revs[r.driver_id]} /> : <div style={{ color: FAINT, padding: 8 }}>Chargement…</div>}</div>}
            </div>);
        })}
      </div>
    </div>
  );
}
