"use client";
// Client profile, like the driver's (Thomas, 2026-12-08). Details (editable), tappable phone / email, credit,
// every trip with its driver, and money (payments, refunds, credits). With no id it creates a client — no seat
// needed. Data: loadq_customer_profile / loadq_customer_save. Writers + admins.
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Contact } from "@/components/Contact";
import { cleanEmail, isValidEmail, BAD_EMAIL } from "../lib/email";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#F0F1F3";
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " $";
const when = (s: string) => new Date(s).toLocaleString("fr-CA", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const DEST: Record<string, string> = { montreal: "Montréal", ottawa: "Ottawa", quebec: "Québec", gatineau: "Gatineau" };
const PAY: Record<string, string> = { interac: "Interac", cash: "comptant", card: "carte", credit: "crédit" };
const KIND: Record<string, string> = { payment: "Paiement", refund: "Remboursement", credit: "Crédit donné", credit_use: "Crédit utilisé" };
const ERR: Record<string, string> = {
  name_required: "Le nom est obligatoire.", bad_phone: "Téléphone à 10 chiffres.", invalid_email: "Courriel invalide.",
  phone_exists: "Ce numéro appartient déjà à un client.", not_found: "Client introuvable.", not_a_list_writer: "Accès réservé à la feuille.",
};
const inp = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: "1.5px solid #D5DAE1", fontSize: 15, outline: "none", background: "#fff", color: INK } as const;
const lab = { fontSize: 11.5, fontWeight: 800, color: "#6B7380", letterSpacing: .4, margin: "12px 0 5px" } as const;

export function CustomerProfile({ id, initial, onClose, onSaved }: {
  id: string | null; initial?: { name?: string; phone?: string; email?: string };
  onClose: () => void; onSaved?: (id: string) => void;
}) {
  const [cid, setCid] = useState<string | null>(id);
  const [p, setP] = useState<any | null>(null);
  const [edit, setEdit] = useState(!id);
  const [f, setF] = useState({ name: initial?.name ?? "", phone: initial?.phone ?? "", email: initial?.email ?? "", notes: "" });
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (x: string) => {
    const { data } = await supabase.rpc("loadq_customer_profile", { p_id: x });
    if (!data?.ok) return setMsg({ t: ERR[data?.error] ?? "Chargement impossible.", bad: true });
    setP(data);
    setF({ name: data.customer.name ?? "", phone: data.customer.phone ?? "", email: data.customer.email ?? "", notes: data.customer.notes ?? "" });
  };
  useEffect(() => { if (cid) load(cid); }, [cid]);

  const save = async () => {
    const em = cleanEmail(f.email);   // 2027-01-02: strip pasted "mailto:", refuse addresses that cannot receive mail
    if (em && !isValidEmail(em)) return setMsg({ t: BAD_EMAIL, bad: true });
    setBusy(true); setMsg(null);
    const { data } = await supabase.rpc("loadq_customer_save", { p_id: cid, p_name: f.name, p_phone: f.phone, p_email: em || null, p_notes: f.notes || null });
    setBusy(false);
    if (!data?.ok) {
      if (data?.error === "phone_exists" && data.id) { setMsg({ t: "Ce numéro est déjà un client — voici son profil." }); setEdit(false); setCid(data.id); return; }
      return setMsg({ t: ERR[data?.error] ?? "Échec.", bad: true });
    }
    setMsg({ t: cid ? "✓ Enregistré." : "✓ Client ajouté." }); setEdit(false);
    setCid(data.id); load(data.id); onSaved?.(data.id);
  };

  const c = p?.customer;
  const trips: any[] = p?.trips ?? [];
  const paid = trips.filter((t) => t.status === "paid" && !t.adjusted).reduce((n, t) => n + t.fare_cents, 0);
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 950, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", color: INK, borderRadius: 16, width: "min(620px, 96vw)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px", borderBottom: `1px solid ${LINE}` }}>
          <div style={{ width: 46, height: 46, borderRadius: 23, background: "#1D4ED8", color: "#fff", fontWeight: 900, fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center" }}>
            {(c?.name ?? f.name ?? "?").slice(0, 1).toUpperCase() || "+"}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 18 }}>{cid ? (c?.name ?? "…") : "Nouveau client"}
              {c?.has_app && <span style={{ fontSize: 10.5, fontWeight: 800, color: "#fff", background: "#1F8A4C", borderRadius: 5, padding: "2px 7px", marginLeft: 8 }}>APP</span>}</div>
            {c && <div style={{ fontSize: 12.5, color: FAINT }}>Client depuis le {new Date(c.created_at).toLocaleDateString("fr-CA", { day: "numeric", month: "long", year: "numeric" })}{c.created_by ? ` · ajouté par ${c.created_by}` : ""}</div>}
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: FAINT }}><X size={22} /></span>
        </div>

        <div style={{ padding: "6px 18px 18px" }}>
          {!edit && c && (
            <div style={{ marginTop: 10 }}>
              <Contact phone={c.phone} email={c.email} size={15} />
              {c.notes && <div style={{ fontSize: 13.5, color: INK2, marginTop: 8, whiteSpace: "pre-wrap" }}>{c.notes}</div>}
              <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 12, fontSize: 13.5, color: INK2 }}>
                <span><b style={{ color: INK }}>{trips.length}</b> voyage{trips.length > 1 ? "s" : ""}</span>
                <span><b style={{ color: INK }}>{money(paid)}</b> payés</span>
                {(p?.credit_cents ?? 0) > 0 && <span style={{ color: "#1D4ED8", fontWeight: 800 }}>Crédit : {money(p.credit_cents)}</span>}
              </div>
              <span onClick={() => setEdit(true)} style={{ display: "inline-block", marginTop: 12, cursor: "pointer", fontWeight: 800, fontSize: 13.5, padding: "8px 13px", borderRadius: 10, border: `1px solid ${LINE}` }}>Modifier</span>
            </div>)}

          {edit && (<>
            <div style={lab}>NOM · NAME</div>
            <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={inp} />
            <div style={lab}>TÉLÉPHONE · PHONE</div>
            <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" style={inp} />
            <div style={lab}>COURRIEL · EMAIL</div>
            <input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} inputMode="email" autoCapitalize="none" style={inp} />
            <div style={lab}>NOTES</div>
            <textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} rows={2} style={{ ...inp, resize: "vertical" }} />
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button disabled={busy} onClick={save} style={{ padding: "10px 16px", borderRadius: 10, border: 0, background: INK, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
                {cid ? "Enregistrer" : "Ajouter le client"}</button>
              <button onClick={() => (cid ? setEdit(false) : onClose())} style={{ padding: "10px 16px", borderRadius: 10, border: `1px solid ${LINE}`, background: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Annuler</button>
            </div>
          </>)}
          {msg && <div style={{ marginTop: 10, fontWeight: 700, fontSize: 13.5, color: msg.bad ? "#C62828" : "#1F8A4C" }}>{msg.t}</div>}

          {c && (<>
            <div style={{ ...lab, marginTop: 18 }}>VOYAGES · CHAUFFEUR</div>
            {trips.length === 0 && <div style={{ fontSize: 13.5, color: FAINT }}>Aucun voyage encore.</div>}
            {trips.map((t) => (
              <div key={t.seat_id} style={{ padding: "8px 0", borderBottom: `1px solid ${GRID}`, fontSize: 13.5 }}>
                <div><b>{when(t.at)}</b> · {t.zone ?? "?"} → {DEST[t.destination ?? ""] ?? t.destination ?? "?"}</div>
                <div style={{ color: INK2 }}>Chauffeur : <b style={{ color: INK }}>{t.driver ?? "—"}</b> · place {t.seat_no} · {money(t.fare_cents)} ·{" "}
                  <span style={{ color: t.adjusted ? "#B45309" : t.status === "paid" ? "#1F8A4C" : "#B4801F", fontWeight: 700 }}>
                    {t.adjusted === "refund" ? "remboursé" : t.adjusted === "credit" ? "crédité" : t.status === "paid" ? `payé ${PAY[t.method] ?? ""}${t.to_driver && t.driver ? ` à ${t.driver}` : ""}` : "non payé"}</span>
                  {" "}· <code>{t.reference}</code></div>
              </div>))}
            {(p?.money ?? []).length > 0 && (<>
              <div style={{ ...lab, marginTop: 18 }}>ARGENT · REÇUS</div>
              {(p.money as any[]).map((m, i) => (
                <div key={i} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: `1px solid ${GRID}`, fontSize: 13 }}>
                  <span style={{ width: 150, color: INK2 }}>{when(m.created_at)}</span>
                  <span style={{ flex: 1 }}>{KIND[m.kind] ?? m.kind}{m.method ? ` · ${PAY[m.method] ?? m.method}` : ""}{m.reason ? ` · ${m.reason}` : ""}</span>
                  <b>{money(m.amount_cents)}</b>
                </div>))}
            </>)}
          </>)}
        </div>
      </div>
    </div>
  );
}
