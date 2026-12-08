"use client";
// Raffle backup (2026-12-05, Thomas: "add it on the tablet as another option" — Register + draw,
// raffle admins only). For a driver standing at the lot whose app fails: register them (registration
// window) or draw their number (draw window). Same server function as the app: the number comes from
// the hat. Data: loadq_raffle_tablet_list / loadq_raffle_tablet_act.
import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { supabase } from "@/lib/supabase";

type Entry = { driver_id: string; name: string; checked_in_at: string; number: number | null };
type List = { is_lead?: boolean; phase: "before" | "checkin" | "draw" | "closed" | "none"; times?: { opens: string; closes: string; draw_opens: string; draw_at: string }; entries: Entry[] };

const ERR: Record<string, string> = {
  not_eligible: "Ce chauffeur n'est pas admissible (vérifié, sans blocage, avec une voiture).", no_vehicle: "Ce chauffeur n'a pas de voiture active.",
  already_checked_in: "Déjà inscrit.", not_checked_in: "Pas inscrit : il fallait s'inscrire avant le tirage.", window_closed: "C'est fermé pour aujourd'hui.",
  not_open: "Pas encore ouvert.", draw_not_open: "Le tirage n'est pas encore ouvert.", duplicate_device: "Appareil déjà utilisé pour un autre chauffeur.",
  not_raffle_admin: "Réservé aux administrateurs du tirage.",
};
const PHASE: Record<string, string> = { before: "Pas encore ouvert", checkin: "Inscriptions ouvertes", draw: "Tirage ouvert", closed: "Terminé pour aujourd'hui", none: "Pas de tirage" };

export function useRaffleAdmin() {
  const [l, setL] = useState<List | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_raffle_tablet_list", { p_zone: "ottawa-universal-grocery" });
    setL(data?.ok ? (data as List) : null);
  }, []);
  useEffect(() => { load(); const iv = setInterval(load, 15000); return () => clearInterval(iv); }, [load]);
  return { l, load };
}

export function RafflePanel({ onClose }: { onClose: () => void }) {
  const { l, load } = useRaffleAdmin();
  const [q, setQ] = useState(""); const [found, setFound] = useState<{ id: string; full_name: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_search_drivers", { p_q: q.trim(), p_limit: 6 });
      setFound(((data as any[]) ?? []).map((d: any) => ({ id: d.id ?? d.driver_id, full_name: d.full_name ?? d.name })));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const act = async (driver: string, name: string, action: "checkin" | "draw") => {
    setBusy(driver); setMsg(null);
    // Principal admin: any time of day (2026-12-08). Others: the normal windows.
    const { data } = l?.is_lead
      ? await supabase.rpc("loadq_raffle_lead_act", { p_zone: "ottawa-universal-grocery", p_driver: driver, p_action: action })
      : await supabase.rpc("loadq_raffle_tablet_act", { p_driver: driver, p_action: action });
    setBusy(null);
    if (data?.error === "already_raffled" && data?.assigned_number) setMsg({ t: `${name} a déjà le n° ${data.assigned_number}.` });
    else if (data?.error) setMsg({ t: ERR[data.error] ?? `Refusé (${data.error}).`, bad: true });
    else if (data?.late) setMsg({ t: `${name} : numéro ${data.assigned_number}${data.position ? ` — ajouté au #${data.position} de la file` : ""}. Dites-le au chauffeur.` });
    else if (data?.early) setMsg({ t: `${name} est inscrit d'avance. Son numéro se tire au tirage, avec le code.` });
    else if (action === "draw") setMsg({ t: `${name} : numéro ${data.assigned_number} — dites-le au chauffeur.` });
    else setMsg({ t: `${name} est inscrit. Au tirage, revenez ici pour tirer son numéro.` });
    setQ(""); setFound([]); load();
  };

  const btn = (bg: string) => ({ padding: "9px 14px", borderRadius: 10, border: 0, background: bg, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" } as const);
  const phase = l?.phase ?? "none";
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: 10 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", color: "#15171C", borderRadius: 16, width: "min(560px, 96vw)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: "1px solid #E3E6EB" }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Tirage — secours tablette</div>
            <div style={{ fontSize: 12.5, color: "#4A5260" }}>Pour un chauffeur présent dont l&apos;app ne marche pas · Universal Grocery</div>
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: "#8A909C", padding: 4 }}><X size={20} /></span>
        </div>
        <div style={{ padding: "12px 16px 16px" }}>
          <div style={{ display: "inline-block", padding: "6px 12px", borderRadius: 20, fontWeight: 800, fontSize: 13,
            background: phase === "draw" ? "#FF8A1A" : phase === "checkin" ? "#1D4ED8" : "#E3E6EB", color: phase === "draw" || phase === "checkin" ? "#fff" : "#4A5260" }}>
            {PHASE[phase]}{l?.times ? ` · inscription ${l.times.opens}–${l.times.closes} · tirage ${l.times.draw_opens}–${l.times.draw_at}` : ""}</div>
          {msg && <div style={{ marginTop: 10, fontWeight: 700, fontSize: 14, color: msg.bad ? "#C62828" : "#1F8A4C" }}>{msg.t}</div>}

          {l?.is_lead && phase !== "checkin" && phase !== "draw" && (
            <div style={{ marginTop: 10, fontSize: 12.5, color: "#4A5260", background: "#FFF6EC", borderRadius: 8, padding: "8px 10px" }}>
              Administrateur principal : vous pouvez agir hors horaire. {phase === "closed"
                ? "Le tirage est fini : « Donner un numéro » donne le numéro suivant et le met en fin de file."
                : "Avant le tirage : « Inscrire » l'inscrit d'avance ; il tirera son numéro avec le code."}
            </div>)}
          {(phase === "checkin" || (l?.is_lead && phase !== "draw")) && (
            <div style={{ marginTop: 12 }}>
              <input id="raffle-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Inscrire un chauffeur : tapez son nom…"
                style={{ width: "100%", boxSizing: "border-box", padding: "11px 12px", fontSize: 15, borderRadius: 10, border: "1.5px solid #D5DAE1" }} />
              {found.map((d) => (
                <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", borderBottom: "1px solid #F0F1F3" }}>
                  <span style={{ flex: 1, fontWeight: 700 }}>{d.full_name}</span>
                  {l?.is_lead && phase === "closed"
                    ? <button disabled={busy === d.id} onClick={() => act(d.id, d.full_name, "draw")} style={btn("#FF8A1A")}>Donner un numéro</button>
                    : <button disabled={busy === d.id} onClick={() => act(d.id, d.full_name, "checkin")} style={btn("#1D4ED8")}>Inscrire</button>}
                </div>))}
            </div>)}

          <div style={{ fontSize: 11.5, fontWeight: 800, color: "#8A909C", letterSpacing: .4, margin: "16px 0 6px" }}>INSCRITS · {l?.entries.length ?? 0}</div>
          {(l?.entries ?? []).map((e) => (
            <div key={e.driver_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 2px", borderBottom: "1px solid #F0F1F3" }}>
              <span style={{ width: 34, height: 34, borderRadius: 17, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 900,
                background: e.number ? "#1F8A4C" : "#F0F1F3", color: e.number ? "#fff" : "#8A909C" }}>{e.number ?? "–"}</span>
              <span style={{ flex: 1, fontWeight: 700 }}>{e.name}</span>
              {(phase === "draw" || (l?.is_lead && phase === "closed")) && !e.number && <button disabled={busy === e.driver_id} onClick={() => act(e.driver_id, e.name, "draw")} style={btn("#FF8A1A")}>Tirer son numéro</button>}
            </div>))}
          {(l?.entries ?? []).length === 0 && <div style={{ fontSize: 13.5, color: "#8A909C" }}>Personne inscrit pour l&apos;instant.</div>}
        </div>
      </div>
    </div>
  );
}
