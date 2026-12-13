"use client";
// Customer card (2026-12-03): tap a customer in the seat panel → their details, their past trips,
// and "Déplacer vers un autre chauffeur" (whole customer, payment kept; same line only).
// Data: loadq_seat_customer / loadq_seat_move_targets / loadq_seat_move (admins + sheet writers).
import { useEffect, useState } from "react";
import { X, ArrowRightLeft } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Contact } from "@/components/Contact";
import { CustomerProfile } from "@/components/CustomerProfile";

type Pal = { ink: string; ink2: string; faint: string; line: string; sheet: string; strip: string; green: string; red: string; amber: string };
type Target = { departed?: boolean; entry_id: string; position: number; status: string; driver: string; car: string | null; color: string | null; plate: string | null; free: number };

const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const fmtPhone = (p: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? ""; };
const when = (s: string | null) => s ? new Date(s).toLocaleString("fr-CA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const PAY: Record<string, string> = { interac: "Interac", cash: "comptant", card: "carte", credit: "crédit" };
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const ERR: Record<string, string> = {
  not_enough_seats: "Pas assez de places libres dans cette voiture.", other_line: "Seulement vers une voiture de la même ligne.",
  target_not_on_line: "Cette voiture n'est plus dans la file.", already_departed: "Une des deux voitures est déjà partie.", payout_sent: "Le chauffeur a déjà été payé pour ce départ.",
  forbidden: "Vous n'avez pas le droit de déplacer ce client.", same_car: "Le client est déjà dans cette voiture.",
};

// moveOnly (2026-12-12): a limited writer (Yannick) transfers a client to another car — no client details, no money.
export function CustomerCard({ seatId, C, onClose, onMoved, moveOnly }: { seatId: string; C: Pal; onClose: () => void; onMoved: (msg: string) => void; moveOnly?: { name: string } }) {
  const [d, setD] = useState<any>(null);
  const [profileId, setProfileId] = useState<string | null>(null);   // « Profil complet » (2026-12-08)
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [pick, setPick] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Refund / credit (2026-12-03)
  const [money_, setMoney] = useState<any>(null);
  const [adj, setAdj] = useState<null | "credit" | "refund">(null);
  const [rMethod, setRMethod] = useState<"interac" | "cash">("interac");
  const [reason, setReason] = useState("");
  const [adjMsg, setAdjMsg] = useState("");

  useEffect(() => {
    if (moveOnly) { setD({ ok: true, seat: { name: moveOnly.name } }); loadTargets(); return; }
    supabase.rpc("loadq_seat_customer", { p_seat: seatId }).then(({ data }) => setD(data?.ok ? data : { error: true }));
    supabase.rpc("loadq_customer_money", { p_seat: seatId }).then(({ data }) => setMoney(data?.ok ? data : null));
  }, [seatId]);

  const doAdjust = async () => {
    if (!adj) return;
    setBusy(true); setErr("");
    const { data } = await supabase.rpc("loadq_seat_adjust", { p_seat: seatId, p_kind: adj, p_method: adj === "refund" ? rMethod : null, p_reason: reason || null });
    setBusy(false);
    if (!data?.ok) return setErr(({ not_paid: "Seule une place payée peut être remboursée ou créditée.", already_adjusted: "Déjà remboursé ou crédité.",
      credit_needs_phone: "Un crédit a besoin du numéro de téléphone du client.", paid_by_credit: "Payé avec un crédit : créditez plutôt que rembourser.",
      forbidden: "Vous n'avez pas le droit de faire ceci." } as Record<string, string>)[data?.error] ?? "Opération impossible.");
    const amt = money(data.amount_cents);
    setAdjMsg((adj === "credit" ? `${amt} crédités` : `${amt} remboursés (${rMethod === "cash" ? "comptant" : "Interac"})`)
      + ` · reçu ${data.receipt_ref}${data.texted ? " envoyé par texto" : ""}`
      + (data.departed ? ` · ${money(data.driver_take_back_cents)} repris sur le prochain paiement du chauffeur.` : " · la place est libérée."));
    setAdj(null); setReason("");
    const m = await supabase.rpc("loadq_customer_money", { p_seat: seatId }); setMoney(m.data?.ok ? m.data : null);
    onMoved("");
  };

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
            {s && !moveOnly && <div style={{ fontSize: 12.5, color: C.ink2 }}>{s.kind === "parcel" ? "Expéditeur" : "Passager"} · réf. {s.reference}</div>}
            {moveOnly && <div style={{ fontSize: 12.5, color: C.ink2 }}>Transférer vers une autre voiture</div>}
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: C.faint, padding: 4 }}><X size={20} /></span>
        </div>
        {s && (
          <div style={{ padding: "8px 16px 14px" }}>
            {!moveOnly && <>
            {profileId && <CustomerProfile id={profileId} onClose={() => setProfileId(null)} />}
            {(s.phone || s.email) && row("Contact", <Contact phone={s.phone} email={s.email} />)}
            {s.kind !== "parcel" && (
              <span onClick={async () => { const { data: cid } = await supabase.rpc("loadq_customer_for_seat", { p_seat: seatId }); if (cid) setProfileId(cid as string); }}
                style={{ display: "inline-block", margin: "6px 0 4px", cursor: "pointer", fontWeight: 800, fontSize: 13, color: "#1D4ED8" }}>Profil complet du client ›</span>)}
            {s.kind === "parcel" && row("Destinataire", <>{s.recipient_name ?? "?"} <Contact phone={s.recipient_phone} /></>)}
            {row(s.seat_nos?.length > 1 ? "Places" : "Place", (s.seat_nos ?? []).join(", "))}
            {row("Paiement", s.status === "paid"
              ? `Payé${s.to_driver && s.driver ? ` à ${s.driver}` : ""} ${PAY[s.method] ?? ""} · ${money(s.fare_cents * (s.seat_nos?.length ?? 1))}`
              : `${s.to_driver && s.driver ? `À payer à ${s.driver}` : "À encaisser"} · ${money(s.fare_cents * (s.seat_nos?.length ?? 1))}`)}
            {row("Inscrit", `${when(s.created_at)}${s.created_by ? " par " + s.created_by : ""}${s.channel === "app" ? " · via l'app" : ""}`)}
            {row("Reçu", s.receipt_sent_at ? `envoyé ${when(s.receipt_sent_at)}${s.receipt_clicks ? ` · lien cliqué ×${s.receipt_clicks}` : ""}` : "pas encore (au départ)")}
            {row("App LOADQ", d.has_app || s.app_installed_at ? "a l'app" : "n'a pas l'app")}
            {money_ && row("Crédit disponible", money_.balance_cents > 0 ? <span style={{ color: C.green }}>{money(money_.balance_cents)} — paiera sa prochaine place</span> : "aucun")}
            {money_?.adjusted && row("Cette réservation", money_.adjusted === "credit" ? "créditée" : "remboursée")}
            {money_?.ledger?.length > 0 && (
              <div style={{ margin: "8px 0 0" }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: C.ink2, letterSpacing: .4, marginBottom: 3 }}>CRÉDITS ET REMBOURSEMENTS</div>
                {money_.ledger.map((l: any, i: number) => (
                  <div key={i} style={{ fontSize: 13, color: C.ink2, padding: "2px 0" }}>
                    {when(l.at)} · {l.kind === "credit" ? "Crédit" : l.kind === "refund" ? `Remboursement ${l.method === "cash" ? "comptant" : "Interac"}` : "Crédit utilisé"}
                    {" "}<b style={{ color: l.amount_cents < 0 ? C.amber : C.ink }}>{money(Math.abs(l.amount_cents))}</b>
                    {l.receipt_ref ? ` · reçu ${l.receipt_ref}${l.texted ? " (texto)" : ""}` : ""}{l.by ? ` · ${l.by}` : ""}</div>))}
              </div>)}
            <div style={{ fontSize: 11.5, fontWeight: 800, color: C.ink2, letterSpacing: .4, margin: "12px 0 4px" }}>VOYAGES PRÉCÉDENTS · {d.history.length}</div>
            {d.history.length === 0 ? <div style={{ fontSize: 13, color: C.faint }}>Premier voyage.</div> :
              d.history.slice(0, 8).map((h: any) => (
                <div key={h.reference} style={{ fontSize: 13, color: C.ink2, padding: "3px 0" }}>
                  {when(h.at)} · {h.zone} → {DEST[h.destination] ?? h.destination} · {h.driver ?? "?"} · {money(h.fare_cents)}</div>))}

            {s.status === "paid" && !money_?.adjusted && (
              <div style={{ marginTop: 14, border: `1.5px solid ${C.line}`, borderRadius: 12, padding: 10 }}>
                {!adj ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button onClick={() => { setAdj("credit"); setErr(""); }} style={btn("#1D4ED8")}>Créditer le client</button>
                    {s.method !== "credit" && <button onClick={() => { setAdj("refund"); setErr(""); }} style={btn("#B45309")}>Rembourser le client</button>}
                  </div>
                ) : (<>
                  <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 6 }}>
                    {adj === "credit" ? `Créditer ${money(s.fare_cents * (s.seat_nos?.length ?? 1))} sur son numéro (paiera sa prochaine place)` : `Rembourser ${money(s.fare_cents * (s.seat_nos?.length ?? 1))}`}</div>
                  {adj === "refund" && (
                    <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                      {(["interac", "cash"] as const).map((m) => (
                        <span key={m} onClick={() => setRMethod(m)} style={{ padding: "8px 12px", borderRadius: 9, fontWeight: 800, fontSize: 13.5, cursor: "pointer",
                          border: `1.5px solid ${rMethod === m ? C.ink : C.line}`, background: rMethod === m ? C.ink : C.sheet, color: rMethod === m ? "#fff" : C.ink2 }}>
                          {m === "cash" ? "Comptant (remis en main)" : "Interac (déjà envoyé)"}</span>))}
                    </div>)}
                  <input id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Raison (ex. n'a pas voyagé)"
                    style={{ width: "100%", boxSizing: "border-box", padding: "9px 11px", borderRadius: 9, border: `1px solid ${C.line}`, background: C.sheet, color: C.ink, fontSize: 14 }} />
                  <div style={{ fontSize: 12, color: C.ink2, marginTop: 6 }}>
                    {"Le client reçoit un reçu par texto. Si la voiture est déjà partie, la part du chauffeur est reprise sur son prochain paiement."}</div>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button disabled={busy} onClick={doAdjust} style={btn(adj === "credit" ? "#1D4ED8" : "#B45309")}>{adj === "credit" ? "Confirmer le crédit" : "Confirmer le remboursement"}</button>
                    <button onClick={() => setAdj(null)} style={btn(C.sheet, C.ink)}>Annuler</button>
                  </div>
                </>)}
              </div>)}
            {adjMsg && <div style={{ marginTop: 8, color: C.green, fontWeight: 700, fontSize: 13.5 }}>{adjMsg}</div>}
            </>}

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
                        <div style={{ fontSize: 12.5, color: C.ink2 }}>{[t.car, t.color, t.plate].filter(Boolean).join(" · ")}{t.status === "loading" ? " · en chargement" : t.departed ? " · déjà parti" : ""}</div></div>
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
