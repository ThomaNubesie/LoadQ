"use client";
// « Historique » — every action on this line for a day, with « Annuler » for the principal admin
// (Thomas, 2026-12-08). Data: loadq_list_undo_history / loadq_list_undo. An undo is done by the same
// functions a writer would use, so it is logged too and can itself be undone. Opens on top of the sheet.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ask } from "@/components/Ask";
import { Wordmark } from "@/components/Brand";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#EEF0F3";
type Row = { id: number; at: string; action: string; actor: string | null; driver: string | null; other: string | null;
  from_pos: number | null; to_pos: number | null; seats: number | null; note: string | null;
  undo: string | null; undone_at: string | null; undone_by: string | null };

const WHAT: Record<string, string> = {
  add: "Ajouté à la file", reinsert: "Remis dans la file", auto_arrival: "Ajouté (arrivée GPS)", swap: "Échange",
  move: "Déplacé", absent: "Absent", absent_1400: "Retiré à 14 h", too_far: "Retiré (trop loin)",
  ottawa_back: "Ottawa en fin de file", ottawa_20h: "Ottawa — 20 h", ottawa_label: "Étiquette Ottawa",
  depart: "Parti (avec clients)", parti: "Parti", parti_cancel: "Blocage levé", delete: "Supprimé",
  urgence: "Urgence accordée", urgence_cancel: "Urgence annulée", add_time: "Temps de chargement",
  seat_sold: "Place vendue", seat_paid: "Place payée", seat_unpaid: "Place remise à non payé",
  seat_release: "Place libérée", seat_restore: "Place rendue", seat_move: "Client déplacé",
  rollcall: "Mise à jour de 14 h", profile_edit: "Profil modifié", doc_submit: "Document",
  vehicle_change: "Voiture changée", vehicle_add: "Voiture ajoutée", credit: "Crédit", onboard: "Nouveau chauffeur",
};
const ERR: Record<string, string> = {
  lead_only: "Réservé à l'administrateur principal.", already_undone: "Déjà annulé.", not_undoable: "Cette action ne s'annule pas.",
  already_queued: "Il est déjà dans la file.", not_on_line: "Il n'est plus dans la file.", seat_not_found: "Place introuvable.",
  left_with_clients: "Parti avec des clients : corrigez les places dans « Départs ».", car_gone: "La voiture est partie.",
  seat_taken: "Cette place est reprise.", not_released: "La place n'est plus libérée.", old_car_gone: "L'ancienne voiture n'est plus là.",
  payout_sent: "Le chauffeur a déjà été payé pour ce départ.", use_refund: "Payé par carte ou crédit : passez par un remboursement.",
};
const time = (s: string) => new Date(s).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" });
const torontoDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

export function UndoHistory({ zone, dest, onClose, onChanged }: { zone: string; dest: string; onClose: () => void; onChanged: () => void }) {
  const [day, setDay] = useState(torontoDay());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [onlyUndo, setOnlyUndo] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_list_undo_history", { p_zone: zone, p_dest: dest, p_day: day });
    if (!data?.ok) { setErr(ERR[data?.error] ?? "Chargement impossible."); return; }
    setErr(null); setRows(data.rows ?? []);
  }, [zone, dest, day]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const undo = async (r: Row) => {
    if (!await ask.confirm(`Annuler : ${WHAT[r.action] ?? r.action}${r.driver ? ` — ${r.driver}` : ""} (${time(r.at)}) ?\n\n${r.undo}.`, { ok: "Annuler l'action" })) return;
    setBusy(r.id); setMsg(null);
    const { data } = await supabase.rpc("loadq_list_undo", { p_log: r.id });
    setBusy(null);
    if (!data?.ok) setMsg({ t: ERR[data?.error] ?? `Impossible (${data?.error ?? "erreur"}).`, bad: true });
    else {
      const p = data.result?.position ?? data.result?.to;
      setMsg({ t: `Annulé — ${r.driver ?? ""}${p ? ` au #${p}` : ""}${data.result?.same_place === false ? " (place la plus proche)" : ""}.` });
    }
    load(); onChanged();
  };

  const shown = (rows ?? []).filter((r) => !onlyUndo || (r.undo && !r.undone_at));
  return (
    <div style={{ minHeight: "100%", background: "#F7F7F5", color: INK }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Historique</span>
        <input type="date" value={day} max={torontoDay()} onChange={(e) => e.target.value && setDay(e.target.value)}
          style={{ marginLeft: "auto", padding: "6px 9px", borderRadius: 8, border: 0, fontSize: 13.5, fontWeight: 700 }} />
        <span onClick={onClose} style={{ cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
      </div>
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "14px 16px 60px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
          <span style={{ fontSize: 13, color: INK2 }}>Toutes les actions de la ligne, la plus récente en haut. « Annuler » remet comme avant ; l&apos;annulation est elle-même enregistrée.</span>
          <label style={{ marginLeft: "auto", fontSize: 13, fontWeight: 700, color: INK2, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={onlyUndo} onChange={(e) => setOnlyUndo(e.target.checked)} /> Annulables seulement</label>
        </div>
        {msg && <div style={{ marginBottom: 10, fontWeight: 700, fontSize: 14, color: msg.bad ? "#C62828" : "#1F8A4C" }}>{msg.t}</div>}
        {err && <div style={{ color: "#C62828", fontWeight: 700 }}>{err}</div>}
        {!err && rows === null && <div style={{ color: FAINT }}>Chargement…</div>}
        {rows && shown.length === 0 && <div style={{ color: FAINT }}>Aucune action ce jour-là.</div>}
        <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflow: "hidden" }}>
          {shown.map((r) => (
            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px", borderBottom: `1px solid ${GRID}`, flexWrap: "wrap",
              opacity: r.undone_at ? .55 : 1 }}>
              <span style={{ width: 44, fontWeight: 800, color: INK2, fontSize: 13 }}>{time(r.at)}</span>
              <div style={{ flex: "1 1 280px", minWidth: 0, fontSize: 13.5 }}>
                <b>{WHAT[r.action] ?? r.action}</b>{r.driver ? <> — {r.driver}</> : null}{r.other ? <> ↔ {r.other}</> : null}
                {(r.from_pos != null || r.to_pos != null) && <span style={{ color: INK2 }}> · {r.from_pos != null ? `#${r.from_pos}` : ""}{r.to_pos != null ? ` → #${r.to_pos}` : ""}</span>}
                {r.note ? <span style={{ color: FAINT }}> · {r.note}</span> : null}
                <div style={{ fontSize: 12, color: FAINT }}>par {r.actor ?? "le système"}
                  {r.undone_at && <b style={{ color: INK2 }}> · annulé à {time(r.undone_at)}{r.undone_by ? ` par ${r.undone_by}` : ""}</b>}</div>
              </div>
              {r.undo && !r.undone_at && (
                <button disabled={busy === r.id} onClick={() => undo(r)} title={r.undo}
                  style={{ padding: "7px 12px", borderRadius: 8, border: `1px solid ${LINE}`, background: "#fff", color: "#C62828", fontWeight: 800, fontSize: 13, cursor: "pointer", opacity: busy === r.id ? .5 : 1 }}>
                  Annuler</button>)}
            </div>))}
        </div>
      </div>
    </div>
  );
}
