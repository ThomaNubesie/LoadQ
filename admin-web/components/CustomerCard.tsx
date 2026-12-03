"use client";
// Customer card (2026-12-03): tap a customer in the seat panel → their details, their past trips,
// and "Déplacer vers un autre chauffeur" (whole customer, payment kept; same line only).
// Data: loadq_seat_customer / loadq_seat_move_targets / loadq_seat_move (admins + sheet writers).
import { useEffect, useState } from "react";
import { X, ArrowRightLeft } from "lucide-react";
import { supabase } from "@/lib/supabase";

type Pal = { ink: string; ink2: string; faint: string; line: string; sheet: string; strip: string; green: string; red: string; amber: string };
type Target = { entry_id: string; position: number; status: string; driver: string; car: string | null; color: string | null; plate: string | null; free: number };

const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const fmtPhone = (p: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? ""; };
const when = (s: string | null) => s ? new Date(s).toLocaleString("fr-CA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const PAY: Record<string, string> = { interac: "Interac", cash: "comptant", card: "carte" };
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const ERR: Record<string, string> = {
  not_enough_seats: "Pas assez de places libres dans cette voiture.", other_line: "Seulement vers une voiture de la même ligne.",
  target_not_on_line: "Cette voiture n'est plus dans la file.", already_departed: "Une des deux voitures est déjà partie.",
  forbidden: "Vous n'avez pas le droit de déplacer ce client.", same_car: "Le client est déjà dans cette voiture.",
};

export function CustomerCard({ seatId, C, onClose, onMoved }: { seatId: string; C: Pal; onClose: () => void; onMoved: (msg: string) => void }) {
  const [d, setD] = useState<any>(null);
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [pick, setPick] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    supabase.rpc("loadq_seat_customer", { p_seat: seatId }).then(({ data }) => setD(data?.ok ? data : { error: true }));
  }, [seatId]);

  const loadTargets = async () => {
    setErr(""); const { data } = await supabase.rpc("loadq_seat_move_targets", { p_seat: seatId });
    setTargets(data?.ok ? data.cars ?? [] : []);
  };
  const move = async () => {
    if (!pick) return;
    setBusy(true); setErr("");
    const { data } = await supabase.rpc("loadq_seat_move", { p_seat: seatId, p_to_entry: pick.entry_id });
    setBusy(false);
    if (!data?.ok) return setErr(ERR[data?.error] ?? "Déplacement impossible.");
    onMoved(`${s.name ?? "Client"} déplacé vers ${data.to_driver} (place${data.moved > 1 ? "s" : ""} ${(data.seat_nos ?? []).join(", ")})`
      + (data.texted ? " — client prévenu par texto." : "."));
  };

  const s = d?.seat;
  const row = (k: string, v: React.ReactNode) => v ? (
    <div style={{ display: "flex", gap: 10, padding: "5px 0", borderBottom: `1px solid ${C.line}`, fontSize: 13.5 }}>
      <span style={{ color: C.ink2, width: 118, flex: "none" }}>{k}</span><span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontWeight: 600 }}>{v}</span>
    </div>) : null;
  const btn = (bg: string, fg = "#fff") => ({ padding: "10px 14px", borderRadius: 10, border: `1.5px solid ${bg}`, background: bg, color: fg, fontWeight: 800, fontSize: 14, cursor: "pointer" } as const);

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: 10 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.sheet, color: C.ink, borderRadius: 16, width: "min(520px, 96vw)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: `1px solid ${C.line}` }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{s?.name ?? (d?.error ? "Client introuvable" : "…")}
              {s?.kind === "parcel" && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: "#8A5A14", borderRadius: 5, padding: "1.5px 6px", marginLeft: 8 }}>COLIS</span>}</div>
            {s && <div style={{ fontSize: 12.5, color: C.ink2 }}>{s.kind === "parcel" ? "Expéditeur" : "Passager"} · réf. {s.reference}</div>}
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: C.faint, padding: 4 }}><X size={20} /></span>
        </div>
        {s && (
          <div style={{ padding: "8px 16px 14px" }}>
            {row("Téléphone", fmtPhone(s.phone))}
            {row("Courriel", s.email)}
            {s.kind === "parcel" && row("Destinataire", `${s.recipient_name ?? "?"}${s.recipient_phone ? " · " + fmtPhone(s.recipient_phone) : ""}`)}
            {row(s.seat_nos?.length > 1 ? "Places" : "Place", (s.seat_nos ?? []).join(", "))}
            {row("Paiement", s.status === "paid" ? `Payé ${PAY[s.method] ?? ""} · ${money(s.fare_cents * (s.seat_nos?.length ?? 1))}` : `À encaisser · ${money(s.fare_cents * (s.seat_nos?.length ?? 1))}`)}
            {row("Inscrit", `${when(s.created_at)}${s.created_by ? " par " + s.created_by : ""}${s.channel === "app" ? " · via l'app" : ""}`)}
            {row("Reçu", s.receipt_sent_at ? `envoyé ${when(s.receipt_sent_at)}${s.receipt_clicks ? ` · lien cliqué ×${s.receipt_clicks}` : ""}` : "pas encore (au départ)")}
            {row("App LOADQ", d.has_app || s.app_installed_at ? "a l'app" : "n'a pas l'app")}
            <div style={{ fontSize: 11.5, fontWeight: 800, color: C.ink2, letterSpacing: .4, margin: "12px 0 4px" }}>VOYAGES PRÉCÉDENTS · {d.history.length}</div>
            {d.history.length === 0 ? <div style={{ fontSize: 13, color: C.faint }}>Premier voyage.</div> :
              d.history.slice(0, 8).map((h: any) => (
                <div key={h.reference} style={{ fontSize: 13, color: C.ink2, padding: "3px 0" }}>
                  {when(h.at)} · {h.zone} → {DEST[h.destination] ?? h.destination} · {h.driver ?? "?"} · {money(h.fare_cents)}</div>))}

            <div style={{ marginTop: 14 }}>
              {targets === null ? (
                <button onClick={loadTargets} style={{ ...btn(C.ink), display: "inline-flex", alignItems: "center", gap: 8 }}><ArrowRightLeft size={16} /> Déplacer vers un autre chauffeur</button>
              ) : (
                <div style={{ border: `1.5px solid ${C.line}`, borderRadius: 12, padding: 10, background: C.strip }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: C.ink2, marginBottom: 6 }}>Choisissez la voiture (même ligne, places libres)</div>
                  {targets.length === 0 && <div style={{ fontSize: 13.5, color: C.faint }}>Aucune voiture avec assez de places libres.</div>}
                  {targets.map((t) => (
                    <div key={t.entry_id} onClick={() => setPick(t)} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 10px", marginBottom: 6, borderRadius: 10, cursor: "pointer",
                      border: `1.5px solid ${pick?.entry_id === t.entry_id ? "#FF8A1A" : C.line}`, background: pick?.entry_id === t.entry_id ? "#FFF4EA" : C.sheet }}>
                      <b style={{ width: 30, color: C.ink2 }}>#{t.position}</b>
                      <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 800 }}>{t.driver}</div>
                        <div style={{ fontSize: 12.5, color: C.ink2 }}>{[t.car, t.color, t.plate].filter(Boolean).join(" · ")}{t.status === "loading" ? " · en chargement" : ""}</div></div>
                      <span style={{ fontSize: 12.5, fontWeight: 800, color: C.green }}>{t.free} libre{t.free > 1 ? "s" : ""}</span>
                    </div>))}
                  <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    <button disabled={!pick || busy} onClick={move} style={{ ...btn("#FF8A1A"), opacity: pick && !busy ? 1 : .5 }}>
                      {pick ? `Déplacer vers ${pick.driver}` : "Déplacer"}</button>
                    <button onClick={() => { setTargets(null); setPick(null); }} style={btn(C.sheet, C.ink)}>Annuler</button>
                  </div>
                </div>
              )}
              {err && <div style={{ marginTop: 8, color: C.red, fontWeight: 700, fontSize: 13.5 }}>{err}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
