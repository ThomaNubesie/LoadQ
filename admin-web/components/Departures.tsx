"use client";
// LoadQ — « Départs » on the sheet (Thomas, 2026-12-06): every car that left this line today, with
// its clients and who has paid. A car may leave with clients still owing (the driver collects on the
// way), so this list stays editable after departure: mark paid (Interac to LoadQ, or collected by the
// driver), put back to not paid, or move a client to another car. The driver's payout follows every
// change on the server (loadq__payout_refresh) until it is paid out.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ask } from "@/components/Ask";
import { CustomerCard } from "@/components/CustomerCard";
import { SeatPanel } from "@/components/Seats";
import { Contact } from "@/components/Contact";
import { money, errText } from "@/components/Seats";
import { Bus, ChevronDown, ChevronRight } from "lucide-react";

type Pal = { ink: string; ink2: string; faint: string; line: string; rule: string;
  ruleSoft: string; sheet: string; strip: string; green: string; red: string; amber: string };

export type RunSeat = {
  id: string; seat_no: number; name: string | null; phone: string | null; kind: string | null;
  recipient_name: string | null; status: "awaiting" | "paid"; method: string | null;
  pay_intent: "interac" | "cash" | null; to_driver: boolean; fare_cents: number; reference: string;
  recipient_phone?: string | null; parcel_eta?: string | null; parcel_dropoff?: string | null; parcel_address?: string | null; parcel_payer?: string | null;
};
type Run = {
  entry_ref: string; driver: string; driver_phone: string | null; car: string | null; plate: string | null;
  departed_at: string; gross_cents: number; net_cents: number; driver_collected_cents: number;
  status: string; sent_at: string | null; editable: boolean; seats: RunSeat[];
};

// 2026-12-07: say who was paid — for now every payment goes to the driver, by name.
export const paidLabel = (s: RunSeat, driver = "chauffeur") =>
  s.status === "paid"
    ? (s.method === "card" ? "Payé à LoadQ · carte" : s.method === "credit" ? "Payé · crédit"
       : s.to_driver ? `Payé à ${driver} · ${s.method === "cash" ? "comptant" : "Interac"}`
       : `Payé à LoadQ · ${s.method === "cash" ? "comptant (écrivain)" : "Interac"}`)
    : `Non payé · ${s.pay_intent === "cash" ? "comptant" : s.pay_intent === "interac" ? "Interac" : "mode ?"}${s.to_driver ? ` à ${driver}` : ""}`;

export function Departures({ zone, dest, C, version, onChanged }: {
  zone: string; dest: string; C: Pal; version: string; onChanged: () => void;
}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [cust, setCust] = useState<string | null>(null);
  // 2026-12-13 (Thomas): a car marked gone stays editable for 3 h — add / remove passengers (principal admin: any time)
  const [editRun, setEditRun] = useState<Run | null>(null);
  const within3h = (r: Run) => Date.now() - new Date(r.departed_at).getTime() < 3 * 3600_000;
  // 2026-12-11 (Thomas): recall a driver after « Parti » — principal admin. Back in loading or at a number,
  // with his clients; from there they can be moved to another car.
  const [isLead, setIsLead] = useState(false);
  const [recall, setRecall] = useState<string | null>(null);
  const [recallPos, setRecallPos] = useState("");
  useEffect(() => { supabase.rpc("loadq_sheet_is_lead").then(({ data }) => setIsLead(data === true)); }, []);
  const doRecall = async (r: Run, loading: boolean) => {
    const pos = loading ? null : parseInt(recallPos, 10);
    if (!loading && !(pos && pos > 0)) return say("Indiquez le numéro dans la file.", true);
    setBusy(true);
    const { data, error } = await supabase.rpc("loadq_list_recall", { p_entry_ref: r.entry_ref, p_pos: pos, p_loading: loading });
    setBusy(false);
    if (error || !data?.ok) {
      const e = data?.error;
      say(e === "payout_sent" ? "Déjà payé au chauffeur — rappel impossible."
        : e === "already_queued" ? `${r.driver} est déjà dans une file.`
        : e === "lead_only" ? "Réservé à l'administrateur principal." : (errText(e) ?? error?.message ?? "Rappel impossible."), true);
    } else {
      say(`${r.driver} rappelé ${loading ? "en chargement" : `au n° ${data.position}`} avec ${data.clients} client${data.clients > 1 ? "s" : ""} — touchez un client › Déplacer pour le changer de voiture.`);
      setRecall(null); setRecallPos("");
    }
    await load(); onChanged();
  };

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_sheet_departures", { p_zone: zone, p_dest: dest });
    if (data?.ok) setRuns(data.runs ?? []);
  }, [zone, dest]);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => { const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);

  const say = (t: string, bad?: boolean) => { setMsg({ t, bad }); setTimeout(() => setMsg(null), 4500); };
  const act = async (fn: () => PromiseLike<any>, ok: string) => {
    setBusy(true); const { data, error } = await fn(); setBusy(false);
    if (error || !data?.ok) say(errText(data?.error) ?? error?.message, true); else say(ok);
    await load(); onChanged();
  };

  const who = (s: RunSeat) => s.name ?? `place ${s.seat_no}`;
  const interacLoadQ = async (s: RunSeat) => {
    if (!await ask.confirm(`Interac reçu par LoadQ pour ${who(s)} (${money(s.fare_cents)}) ?`, { ok: "Oui, reçu" })) return;
    act(() => supabase.rpc("loadq_seat_mark_paid", { p_seat: s.id, p_method: "interac", p_reference: null }), `${who(s)} — payé (Interac LoadQ).`);
  };
  const toDriver = async (s: RunSeat, m: "cash" | "interac", drv: string) => {
    if (!await ask.confirm(`${who(s)} a payé ${money(s.fare_cents)} ${m === "cash" ? "comptant" : "par Interac"} à ${drv} ?\n\n${drv} garde cet argent : aucun frais LoadQ.`, { ok: `Oui, payé à ${drv}` })) return;
    act(() => supabase.rpc("loadq_seat_driver_collected", { p_seat: s.id, p_method: m }), `${who(s)} — payé à ${drv}.`);
  };
  const unpaid = async (s: RunSeat) => {
    if (!await ask.confirm(`Remettre ${who(s)} à « non payé » ?`, { ok: "Non payé" })) return;
    act(() => supabase.rpc("loadq_seat_mark_unpaid", { p_seat: s.id }), `${who(s)} — remis à non payé.`);
  };

  if (!runs.length) return null;
  const owingAll = runs.reduce((n, r) => n + r.seats.filter((s) => s.status !== "paid").length, 0);

  return (
    <div style={{ borderTop: `1px solid ${C.line}`, background: C.sheet }}>
      {editRun && <SeatPanel entryId={editRun.entry_ref} driver={editRun.driver} C={C as any} departed
        onClose={() => setEditRun(null)} onChanged={() => { load(); onChanged(); }} onDeparted={() => {}} />}
      {cust && <CustomerCard seatId={cust} C={C as any} onClose={() => setCust(null)}
        onMoved={async (m) => { if (m) { setCust(null); say(m); } await load(); onChanged(); }} />}
      <div onClick={() => setAll((v) => !v)}
        style={{ padding: "11px 18px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", background: C.strip, fontSize: 14 }}>
        <Bus size={16} style={{ color: C.ink2 }} />
        <b>Départs aujourd'hui · {runs.length}</b>
        {owingAll > 0 && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: C.amber, borderRadius: 5, padding: "2px 7px" }}>
          {owingAll} NON PAYÉ{owingAll > 1 ? "S" : ""}</span>}
        <span style={{ marginLeft: "auto", color: C.faint, fontSize: 13 }}>{all ? "masquer" : "afficher"}</span>
      </div>

      {all && runs.map((r) => {
        const owing = r.seats.filter((s) => s.status !== "paid");
        const isOpen = open[r.entry_ref] ?? owing.length > 0;
        const locked = r.status !== "due" || !!r.sent_at;
        return (
          <div key={r.entry_ref} style={{ borderTop: `1px solid ${C.ruleSoft}` }}>
            <div onClick={() => setOpen((o) => ({ ...o, [r.entry_ref]: !isOpen }))}
              style={{ padding: "10px 18px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", flexWrap: "wrap" }}>
              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <b style={{ fontSize: 15 }}>{r.driver}</b>
              <span style={{ fontSize: 13, color: C.ink2 }}>
                parti {new Date(r.departed_at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })}
                {r.car ? ` · ${r.car}` : ""}{r.plate ? ` · ${r.plate}` : ""} · {r.seats.length} client{r.seats.length > 1 ? "s" : ""}
              </span>
              <span style={{ marginLeft: "auto", fontSize: 13, fontWeight: 800, color: owing.length ? C.amber : C.green }}>
                {owing.length ? `${owing.length} non payé · ${money(owing.reduce((n, s) => n + s.fare_cents, 0))}` : "tout payé"}
              </span>
            </div>
            {isOpen && (
              <div style={{ padding: "0 18px 10px 43px" }}>
                {r.editable && !locked && (within3h(r) || isLead) && (
                  <div style={{ padding: "4px 0 6px" }}><SmallBtn C={C} disabled={busy} onClick={() => setEditRun(r)}>
                    ✎ Modifier les places{within3h(r) ? ` (jusqu'à ${new Date(new Date(r.departed_at).getTime() + 3 * 3600_000).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })})` : ""}</SmallBtn></div>)}
                {isLead && !locked && (recall !== r.entry_ref
                  ? <div style={{ padding: "4px 0 8px" }}><SmallBtn C={C} disabled={busy} onClick={() => { setRecall(r.entry_ref); setRecallPos(""); }}>↩ Rappeler dans la file</SmallBtn></div>
                  : <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "6px 10px", margin: "2px 0 8px", border: `1.5px solid ${C.amber}`, borderRadius: 9 }}>
                      <b style={{ fontSize: 13.5 }}>Rappeler {r.driver} avec ses {r.seats.length} client{r.seats.length > 1 ? "s" : ""} :</b>
                      <SmallBtn C={C} disabled={busy} onClick={() => doRecall(r, true)}>En chargement</SmallBtn>
                      <span style={{ fontSize: 13, color: C.ink2 }}>ou au n°</span>
                      <input value={recallPos} onChange={(e) => setRecallPos(e.target.value.replace(/\D/g, ""))} inputMode="numeric"
                        style={{ width: 52, padding: "6px 8px", borderRadius: 7, border: `1px solid ${C.line}`, fontSize: 14, fontWeight: 700, textAlign: "center", background: "transparent", color: "inherit" }} />
                      <SmallBtn C={C} disabled={busy || !recallPos} onClick={() => doRecall(r, false)}>Rappeler</SmallBtn>
                      <SmallBtn C={C} disabled={busy} onClick={() => setRecall(null)}>Annuler</SmallBtn>
                    </div>)}
                {r.seats.map((s) => (
                  <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: `1px solid ${C.ruleSoft}`, flexWrap: "wrap" }}>
                    <span style={{ width: 22, textAlign: "center", fontWeight: 800, color: C.faint }}>{s.seat_no}</span>
                    <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                      <span onClick={() => r.editable && setCust(s.id)} title={r.editable ? "Voir le client / déplacer" : undefined}
                        style={{ fontWeight: 700, cursor: r.editable ? "pointer" : "default", textDecoration: r.editable ? "underline" : "none",
                          textDecorationColor: C.line, textUnderlineOffset: 3 }}>{who(s)}</span>
                      {s.kind === "parcel" && <span style={{ fontSize: 10, fontWeight: 800, color: "#fff", background: "#8A5A14", borderRadius: 5, padding: "1.5px 6px", marginLeft: 7 }}>COLIS</span>}
                      {s.kind === "parcel" && (s.recipient_name || s.parcel_dropoff || s.parcel_address) && (
                        <div style={{ fontSize: 12, color: "#8A5A14", fontWeight: 700, marginTop: 1 }}>
                          → {s.recipient_name ?? "?"}{s.recipient_phone ? <> <Contact phone={s.recipient_phone} size={12} color="#8A5A14" /></> : null}
                          {(s.parcel_address || s.parcel_dropoff) ? ` · dépôt : ${s.parcel_address || s.parcel_dropoff}` : ""}
                          {s.parcel_eta ? ` · livraison estimée ${new Date(s.parcel_eta).toLocaleString("fr-CA", { timeZone: "America/Toronto", weekday: "short", hour: "2-digit", minute: "2-digit" }).replace(/(\d{1,2}):(\d{2})/, "$1 h $2")}` : ""}
                          {s.parcel_payer ? ` · payé par ${{ sender: "l'expéditeur", recipient: "le destinataire", split: "les deux" }[s.parcel_payer as "sender"] ?? s.parcel_payer}` : ""}
                        </div>)}
                      {s.phone && <span style={{ marginLeft: 8 }}><Contact phone={s.phone} size={12.5} /></span>}
                      <div style={{ fontSize: 12, marginTop: 1, color: s.status === "paid" ? C.green : C.amber, fontWeight: 700 }}>
                        {paidLabel(s, r.driver)} · {money(s.fare_cents)} · <code style={{ color: C.ink2, fontWeight: 500 }}>{s.reference}</code>
                      </div>
                    </div>
                    {!locked && (s.status !== "paid" ? (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {/* Interac-to-the-driver seats: the money can only have gone to the driver. */}
                        {!s.to_driver && <SmallBtn C={C} disabled={busy} onClick={() => interacLoadQ(s)}>Interac reçu par LoadQ</SmallBtn>}
                        <SmallBtn C={C} disabled={busy} onClick={() => toDriver(s, s.pay_intent === "interac" ? "interac" : "cash", r.driver)}>
                          {`Payé à ${r.driver} · ${s.pay_intent === "interac" ? "Interac" : "comptant"}`}</SmallBtn>
                        {r.editable && <SmallBtn C={C} disabled={busy} onClick={() => setCust(s.id)}>Déplacer</SmallBtn>}
                      </div>
                    ) : (
                      <div style={{ display: "flex", gap: 6 }}>
                        {s.method !== "card" && s.method !== "credit" && <SmallBtn C={C} disabled={busy} onClick={() => unpaid(s)}>Non payé</SmallBtn>}
                        {r.editable && <SmallBtn C={C} disabled={busy} onClick={() => setCust(s.id)}>Déplacer</SmallBtn>}
                      </div>
                    ))}
                  </div>
                ))}
                {r.seats.length === 0 && <div style={{ fontSize: 13, color: C.faint, padding: "6px 0" }}>Aucun client inscrit sur la feuille.</div>}
                <div style={{ fontSize: 12, color: C.ink2, marginTop: 6 }}>
                  Encaissé {money(r.gross_cents)}{r.driver_collected_cents ? ` · dont ${money(r.driver_collected_cents)} gardé par le chauffeur` : ""} · versement chauffeur {money(r.net_cents)}
                  {locked && <b style={{ color: C.ink }}> · chauffeur déjà payé — figé</b>}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {msg && <div style={{ padding: "9px 18px", fontSize: 13.5, fontWeight: 700, color: msg.bad ? C.red : C.green }}>{msg.t}</div>}
    </div>
  );
}

function SmallBtn({ C, children, onClick, disabled }: { C: Pal; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      style={{ padding: "7px 11px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.sheet, color: C.ink,
        fontWeight: 700, fontSize: 12.5, cursor: "pointer", opacity: disabled ? .5 : 1 }}>{children}</button>
  );
}
