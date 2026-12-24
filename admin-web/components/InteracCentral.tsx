"use client";
// 2026-12-24 (Thomas): one Interac account for every payment text, editable here, with an on/off switch.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

// ON  → every Interac text (and every seat already waiting for an Interac payment) gives this account.
// OFF → each driver's own Interac method (email / phone / both), as before.
export default function InteracCentral({ onChange }: { onChange?: (on: boolean) => void } = {}) {
  const [st, setSt] = useState<{ on: boolean; to: string; name: string; can_edit: boolean; pending_seats: number } | null>(null);
  const [to, setTo] = useState(""); const [name, setName] = useState("");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => {
    supabase.rpc("loadq_interac_central_get").then(({ data }) => {
      if (data?.ok) { setSt(data); setTo(data.to ?? ""); setName(data.name ?? ""); }
    });
  }, []);
  if (!st) return null;
  const ERR: Record<string, string> = {
    lead_only: "Réservé à l'administrateur principal.", account_required: "Entrez le compte avant d'activer.",
    bad_email: "Courriel invalide.", bad_phone: "Numéro invalide (10 chiffres).",
  };
  const save = async (on: boolean) => {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("loadq_interac_central_set", { p_on: on, p_to: to, p_name: name });
    setBusy(false);
    if (error || !data?.ok) return setMsg({ ok: false, t: ERR[data?.error] ?? error?.message ?? "Refusé." });
    setSt((s) => s && { ...s, on: data.on, to: data.to, name: data.name }); setTo(data.to); setName(data.name); onChange?.(data.on);
    setMsg({ ok: true, t: data.on
      ? `Activé : tous les virements Interac vont à ${data.to}.${data.seats_switched ? ` ${data.seats_switched} place(s) en attente mise(s) à jour.` : ""}`
      : `Désactivé : chaque chauffeur reçoit les virements à sa propre méthode.${data.seats_switched ? ` ${data.seats_switched} place(s) en attente mise(s) à jour.` : ""}` });
  };
  const dis = !st.can_edit || busy;
  return (
    <div style={{ ...S.group, border: "1.5px solid " + (st.on ? "#12A150" : "#E0E6F0"), borderRadius: 14, padding: "14px 14px 12px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={S.label}>Compte Interac central</div>
          <div style={S.help}>{st.on
            ? "ACTIVÉ — chaque texto Interac donne ce compte, pour toutes les places."
            : "DÉSACTIVÉ — chaque texto Interac donne la méthode choisie par le chauffeur."}</div>
        </div>
        <button onClick={() => save(!st.on)} disabled={dis} aria-label="Compte Interac central"
          style={{ ...S.toggle, background: st.on ? "#12A150" : "#C9CCD4", opacity: dis ? .5 : 1 }}>
          <span style={{ ...S.knob, transform: st.on ? "translateX(22px)" : "translateX(2px)" }} />
        </button>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <input value={to} onChange={(e) => setTo(e.target.value)} disabled={dis} placeholder="Courriel ou téléphone Interac"
          style={{ ...S.input, width: "auto", flex: "2 1 220px", textAlign: "left" }} />
        <input value={name} onChange={(e) => setName(e.target.value)} disabled={dis} placeholder="Nom du titulaire (facultatif)"
          style={{ ...S.input, width: "auto", flex: "1 1 160px", textAlign: "left" }} />
        <button onClick={() => save(st.on)} disabled={dis}
          style={{ padding: "9px 14px", borderRadius: 9, border: 0, background: "#15171C", color: "#fff", fontWeight: 800, fontSize: 13.5, cursor: "pointer", opacity: dis ? .5 : 1 }}>
          Enregistrer
        </button>
      </div>
      {!st.can_edit && <div style={{ ...S.help, marginTop: 8 }}>Seul l'administrateur principal peut modifier ce compte.</div>}
      <div style={{ ...S.key, marginTop: 8 }}>{st.pending_seats} place(s) attendent un virement Interac en ce moment — elles suivent le réglage.</div>
      {msg && <div style={{ ...(msg.ok ? S.ok : S.err), marginTop: 10, marginBottom: 0 }}>{msg.ok ? "✓ " : ""}{msg.t}</div>}
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  group: { marginBottom: 22, background: "#FFFFFF", color: "#15171C", fontFamily: "-apple-system,'Segoe UI',Roboto,Arial,sans-serif" },
  label: { fontSize: 14.5, fontWeight: 700 },
  help:  { fontSize: 12.5, color: "#5A6273", lineHeight: 1.45, marginTop: 2 },
  key:   { fontSize: 10.5, color: "#A8A29A", marginTop: 4, fontFamily: "ui-monospace,Menlo,monospace" },
  toggle:{ width: 46, height: 26, borderRadius: 20, border: "none", position: "relative", cursor: "pointer", padding: 0, transition: "background .15s", flex: "none" },
  knob:  { position: "absolute", top: 2, left: 0, width: 22, height: 22, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.3)", transition: "transform .15s" },
  input: { width: 116, padding: "9px 10px", fontSize: 14, borderRadius: 9, border: "1.5px solid #E0E6F0", textAlign: "right", fontFamily: "inherit", color: "#15171C", background: "#fff" },
  err:   { background: "#FDECEA", border: "1px solid #F5C6C2", color: "#B4231A", borderRadius: 10, padding: "10px 12px", fontSize: 13, marginBottom: 14 },
  ok:    { background: "#EAF7F0", border: "1px solid #9FD9BE", color: "#1F7A4D", borderRadius: 10, padding: "10px 12px", fontSize: 13, marginBottom: 14, fontWeight: 700 },
};
