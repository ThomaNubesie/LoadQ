"use client";
// Tap a driver's name on the sheet → their profile.
// Any list writer: view, and change the phone + the vehicle.
// The lead admin (Thomas): also the name, email, verified and blocked.
// The database enforces the split (loadq_sheet_driver_update); this only hides what you
// can't change.
import { useEffect, useState } from "react";
import { X, Phone, ShieldCheck, Ban, Star, Camera } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { ask } from "@/components/Ask";
import { DOC_KINDS, DOC_STATUS_FR, uploadDriverDoc } from "@/components/DriverDocs";
import { CarPicker, COLOR_EN } from "@/components/CarPicker";
import { VoyagesView } from "@/components/Voyages";
import { DriverReviews } from "@/components/Reviews";

type Veh = { id: string; make: string | null; model: string | null; year: number | null; color: string | null;
  plate: string | null; seats: number | null; is_active: boolean };
type Drv = { id: string; full_name: string; previous_name: string | null; phone: string | null; email: string | null;
  avatar_url: string | null; verified: boolean; blocked: boolean; rating_avg: number | null; rating_count: number | null;
  service_city: string | null; created_at: string };

const ERR: Record<string, string> = {
  not_a_list_writer: "Vous n'avez pas le droit d'écrire ce registre.",
  lead_only: "Seul Thomas peut changer le nom, le courriel, la vérification ou le blocage.",
  bad_phone: "Numéro de téléphone invalide (10 chiffres).",
  invalid_email: "Adresse courriel invalide.",
  name_required: "Le nom ne peut pas être vide.",
  bad_year: "Année invalide.",
  bad_seats: "Nombre de places invalide (1 à 14).",
  vehicle_not_found: "Véhicule introuvable.",
  not_found: "Chauffeur introuvable.",
  restricted: "Accès restreint — demandez à Thomas.",
};

// Defined at module scope so inputs keep focus while typing.
const inp = { width: "100%", boxSizing: "border-box", padding: "11px 12px", borderRadius: 10, border: "1.5px solid #D5DAE1",
  fontSize: 15.5, outline: "none", background: "#fff", color: "#15171C" } as const;
const ro = { ...inp, background: "#F3F5F8", color: "#59616E", border: "1.5px solid #E6E9EE" } as const;
const lab = { fontSize: 11.5, fontWeight: 800, color: "#6B7380", letterSpacing: .4, margin: "12px 0 5px" } as const;
const Field = ({ label, value, onChange, edit, mode }: { label: string; value: string; onChange: (s: string) => void; edit: boolean; mode?: "tel" | "email" | "numeric" }) => (
  <div><div style={lab}>{label}</div>
    <input value={value} readOnly={!edit} onChange={(e) => onChange(e.target.value)} inputMode={mode === "numeric" ? "numeric" : mode}
      style={edit ? inp : ro} /></div>
);
const Toggle = ({ full, on, set, label, icon, danger }: { full: boolean; on: boolean; set: (b: boolean) => void; label: string; icon: React.ReactNode; danger?: boolean }) => (
  <div onClick={() => full && set(!on)} style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, padding: "11px 12px", borderRadius: 10,
    border: `1.5px solid ${on ? (danger ? "#C62828" : "#1F8A4C") : "#D5DAE1"}`, background: on ? (danger ? "#FDECEC" : "#EAF6EF") : "#fff",
    cursor: full ? "pointer" : "default", opacity: full ? 1 : .7, fontWeight: 700, fontSize: 14, WebkitTapHighlightColor: "transparent" }}>
    {icon}{label}: {on ? "oui" : "non"}
  </div>
);


// − / + seat count; shows how many passengers that leaves (the driver takes one seat).
function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const b = { width: 40, height: 40, borderRadius: 9, border: "1.5px solid #D5DAE1", background: "#fff", fontSize: 20, fontWeight: 800, cursor: "pointer", color: "#15171C" } as const;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <button type="button" style={b} onClick={() => onChange(Math.max(2, value - 1))}>−</button>
      <span style={{ minWidth: 26, textAlign: "center", fontSize: 18, fontWeight: 800 }}>{value}</span>
      <button type="button" style={b} onClick={() => onChange(Math.min(15, value + 1))}>+</button>
      <span style={{ fontSize: 12.5, color: "#6B7380" }}>= {Math.max(0, value - 1)} passager{value - 1 > 1 ? "s" : ""}</span>
    </div>
  );
}
const pill = (c: string) => ({ display: "inline-flex", alignItems: "center", padding: "9px 13px", borderRadius: 10, cursor: "pointer", fontWeight: 800,
  fontSize: 13.5, color: "#fff", background: c, border: `1.5px solid ${c}`, WebkitTapHighlightColor: "transparent" } as const);

export function DriverProfile({ driverId, onClose, onChanged }: { driverId: string; onClose: () => void; onChanged: () => void }) {
  const [level, setLevel] = useState<"full" | "basic" | "limited">("basic");
  const [d, setD] = useState<Drv | null>(null);
  const [vehs, setVehs] = useState<Veh[]>([]);
  const [docs, setDocs] = useState<{ doc_type: string; label: string; status: string; expired: boolean; expires_on: string | null; notes: string | null }[]>([]);
  const [upFor, setUpFor] = useState<string | null>(null);
  // New car (2026-11-30): same pickers as the new-driver form. seats count the driver (7 = 6 passengers).
  // Interac preference (2026-12-05): where passengers send the driver's Interac, while it goes to drivers.
  const [ix, setIx] = useState<{ pref: string | null; email: string; phone: string; mode: boolean } | null>(null);
  const [ixMsg, setIxMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  useEffect(() => {
    supabase.rpc("loadq_sheet_driver_interac", { p_driver: driverId }).then(({ data }) => {
      if (data?.ok) setIx({ pref: data.pref ?? null, email: data.email ?? data.account_email ?? "", phone: data.phone ?? data.account_phone ?? "", mode: !!data.mode_driver });
    });
  }, [driverId]);
  const saveIx = async (pref: string) => {
    if (!ix) return;
    const { data } = await supabase.rpc("loadq_sheet_driver_interac", { p_driver: driverId, p_pref: pref, p_email: ix.email, p_phone: ix.phone, p_save: true });
    if (!data?.ok) return setIxMsg({ t: data?.error === "email_required" ? "Entrez un courriel Interac valide." : data?.error === "phone_required" ? "Entrez un numéro Interac valide." : "Enregistrement impossible.", bad: true });
    setIx({ ...ix, pref: data.pref }); setIxMsg({ t: "Préférence Interac enregistrée." });
  };
  const [adding, setAdding] = useState(false);
  const [nv, setNv] = useState({ make: "", model: "", color: "", plate: "", seats: 7, useNow: true });
  const [vMsg, setVMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  // Voyages open over the profile, inside the sheet (2026-12-06) — no page change.
  const [voyOpen, setVoyOpen] = useState(false);
  const [ott, setOtt] = useState<{ ottawa: boolean; manual: boolean | null; auto: boolean } | null>(null);
  // How often and on which weekdays he works (2026-12-08) — same counting as « Équipe ».
  const [work, setWork] = useState<{ days: number; departure_days: number; departures: number; dow: number[]; recent: string[] | null } | null>(null);
  const [workBack, setWorkBack] = useState(90);
  useEffect(() => {
    supabase.rpc("loadq_driver_work_pattern", { p_driver: driverId, p_days: workBack }).then(({ data }) => setWork(data?.ok ? data : null));
  }, [driverId, workBack]);
  // Raffle probation (2026-12-06): any writer sees it; an admin sets the end date or waives it.
  type Prob = { in_probation: boolean; waived: boolean; shortened: boolean; ends_at: string; days_left: number; days_total: number; signed_up_at: string;
    days_departed?: number; days_at_lot?: number; days_absent?: number; trips?: number; day_kinds?: string[] };
  const [prob, setProb] = useState<{ p: Prob | null; edit: boolean } | null>(null);
  const [probDate, setProbDate] = useState("");
  const [probMsg, setProbMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const loadProb = async (action?: string, until?: string) => {
    const { data } = await supabase.rpc("loadq_sheet_driver_probation", { p_driver: driverId, p_action: action ?? null, p_until: until ?? null });
    if (!data?.ok) { if (action) setProbMsg({ t: data?.error === "admin_only" ? "Réservé aux admins." : data?.error === "date_required" ? "Choisissez une date." : "Échec.", bad: true }); return; }
    setProb({ p: data.probation, edit: !!data.can_edit });
    if (action) setProbMsg({ t: "✓ Enregistré." });
  };
  useEffect(() => { loadProb(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [driverId]);
  // « Parti » blocks (2026-12-08): 8 hours off a lot; only the principal admin lifts one early.
  const [parti, setParti] = useState<{ zone_id: string; zone: string | null; until: string; by: string | null; note: string | null }[]>([]);
  const [partiMsg, setPartiMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const loadParti = () => supabase.rpc("loadq_driver_parti", { p_driver: driverId }).then(({ data }) => setParti(Array.isArray(data) ? data : []));
  useEffect(() => { loadParti(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [driverId]);
  const liftParti = async (zone: string) => {
    if (!await ask.confirm("Lever le blocage ? Il pourra revenir sur la file de ce lot tout de suite.", { ok: "Lever le blocage" })) return;
    const { data } = await supabase.rpc("loadq_list_parti_cancel", { p_driver: driverId, p_zone: zone });
    setPartiMsg(data?.ok ? { t: "✓ Blocage levé." } : { t: data?.error === "lead_only" ? "Seul l'administrateur principal peut lever ce blocage." : "Échec.", bad: true });
    loadParti();
  };
  const [ottMsg, setOttMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [ottBusy, setOttBusy] = useState(false);
  const [vid, setVid] = useState<string | null>(null);
  const [f, setF] = useState({ full_name: "", phone: "", email: "", verified: false, blocked: false });
  const [v, setV] = useState({ make: "", model: "", year: "", color: "", plate: "", seats: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);

  const pickVeh = (list: Veh[], id: string | null) => {
    const x = list.find((y) => y.id === id) ?? list[0];
    setVid(x?.id ?? null);
    setV(x ? { make: x.make ?? "", model: x.model ?? "", year: x.year ? String(x.year) : "", color: x.color ?? "",
      plate: x.plate ?? "", seats: x.seats ? String(x.seats) : "" } : { make: "", model: "", year: "", color: "", plate: "", seats: "" });
  };

  const load = async (keepVid?: string | null) => {
    const { data } = await supabase.rpc("loadq_sheet_driver_get", { p_driver: driverId });
    if (!data?.ok) { setMsg({ t: ERR[data?.error] ?? "Impossible de charger le profil.", bad: true }); return; }
    supabase.rpc("loadq_ottawa_flags", { p_ids: [driverId] }).then(({ data: o }) => setOtt(o?.[driverId] ?? null));
    setLevel(data.level); setD(data.driver); setVehs(data.vehicles ?? []); setDocs(data.docs ?? []);
    setF({ full_name: data.driver.full_name ?? "", phone: data.driver.phone ?? "", email: data.driver.email ?? "",
      verified: !!data.driver.verified, blocked: !!data.driver.blocked });
    pickVeh(data.vehicles ?? [], keepVid ?? null);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [driverId]);

  const full = level === "full";
  // A limited writer (2026-12-09, Yannick Kid): sees the driver, no phone / email / documents, edits nothing.
  const limited = level === "limited";

  const addCar = async () => {
    if (!nv.make.trim()) return setVMsg({ t: "Choisissez la marque.", bad: true });
    const { data } = await supabase.rpc("loadq_sheet_vehicle_add", { p_driver: driverId, p_make: nv.make, p_model: nv.model,
      p_color: COLOR_EN[nv.color] ?? nv.color, p_plate: nv.plate, p_seats: nv.seats, p_use_now: nv.useNow });
    if (!data?.ok) return setVMsg({ t: data?.error === "bad_seats" ? "Nombre de places invalide." : "Ajout impossible.", bad: true });
    setAdding(false); setNv({ make: "", model: "", color: "", plate: "", seats: 7, useNow: true });
    setVMsg({ t: `Voiture ajoutée (${data.plate})` + (data.use?.on_line ? " — utilisée dans la file." : data.use?.reason === "seats_sold" ? " — pas changée dans la file : des places sont déjà vendues." : ".") });
    await load(data.vehicle_id); onChanged();
  };
  const useCar = async (id: string) => {
    const { data } = await supabase.rpc("loadq_sheet_vehicle_use", { p_driver: driverId, p_vehicle: id });
    if (!data?.ok) return setVMsg({ t: "Changement impossible.", bad: true });
    setVMsg({ t: data.on_line ? "Cette voiture est maintenant utilisée dans la file." : data.reason === "seats_sold"
      ? "Voiture par défaut changée, mais pas dans la file : des places sont déjà vendues." : "Voiture par défaut changée." });
    await load(id); onChanged();
  };

  // Ottawa label: null = automatic (UG only in the last 30 days), true/false = a writer's choice.
  const setOttawa = async (v: boolean | null) => {
    if (ottBusy) return;
    setOttBusy(true); setOttMsg(null);
    const { data, error } = await supabase.rpc("loadq_set_ottawa", { p_driver: driverId, p_value: v });
    setOttBusy(false);
    if (error || !data?.ok) { setOttMsg({ t: "Non enregistré — réessayez.", bad: true }); return; }
    setOtt({ ottawa: data.ottawa, manual: data.manual, auto: data.auto });
    setOttMsg({ t: `✓ Enregistré — ${data.ottawa ? "OTTAWA : passe en fin de file à 19 h" : "pas Ottawa"}${v === null ? " (automatique)" : ""}.` });
    onChanged();
  };

  // Photograph one document straight from the profile (e.g. the registration brought later).
  const addDoc = async (docType: string, file: File) => {
    setUpFor(docType);
    const why = await uploadDriverDoc(driverId, docType, file);
    setUpFor(null);
    const label = DOC_KINDS.find((k) => k.type === docType)?.fr ?? docType;
    setMsg(why ? { t: `${label} : ${why}.`, bad: true } : { t: `${label} envoyé — en attente d'approbation.` });
    await load(vid); onChanged();
  };

  const save = async () => {
    if (!d) return;
    const body: Record<string, unknown> = {};
    if (f.phone.trim() !== (d.phone ?? "")) body.phone = f.phone;
    if (full) {
      if (f.full_name.trim() !== d.full_name) body.full_name = f.full_name;
      if (f.email.trim().toLowerCase() !== (d.email ?? "")) body.email = f.email;
      if (f.verified !== d.verified) body.verified = f.verified;
      if (f.blocked !== d.blocked) {
        if (f.blocked && !await ask.confirm(`Bloquer ${d.full_name} ? Il ne pourra plus utiliser LoadQ.`, { danger: true, ok: "Bloquer" })) return;
        body.blocked = f.blocked;
      }
    }
    const cur = vehs.find((x) => x.id === vid);
    if (cur) {
      const was = { make: cur.make ?? "", model: cur.model ?? "", year: cur.year ? String(cur.year) : "", color: cur.color ?? "",
        plate: cur.plate ?? "", seats: cur.seats ? String(cur.seats) : "" };
      if (JSON.stringify(was) !== JSON.stringify(v)) body.vehicle = v;
    }
    if (!Object.keys(body).length) { setMsg({ t: "Aucun changement." }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("loadq_sheet_driver_update", { p_driver: d.id, p_vehicle: vid, p_body: body });
    setBusy(false);
    if (error || !data?.ok) { setMsg({ t: ERR[data?.error] ?? "Enregistrement impossible.", bad: true }); return; }
    setMsg({ t: "Enregistré." });
    await load(vid); onChanged();
  };

  if (voyOpen) return (
    <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", background: "#F7F7F5" }}>
      <VoyagesView driverId={driverId} onClose={() => setVoyOpen(false)} />
    </div>
  );

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 900, background: "rgba(0,0,0,.45)", display: "flex",
      alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", color: "#15171C", borderRadius: 16,
        width: "min(620px, 100%)", maxHeight: "92vh", overflowY: "auto", WebkitOverflowScrolling: "touch" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "15px 18px", borderBottom: "1px solid #E6E9EE",
          position: "sticky", top: 0, background: "#fff", zIndex: 1 }}>
          {d?.avatar_url
            ? <img src={d.avatar_url} alt="" style={{ width: 48, height: 48, borderRadius: 24, objectFit: "cover" }} />
            : <div style={{ width: 48, height: 48, borderRadius: 24, background: "#FF8A1A", color: "#fff", fontWeight: 800, fontSize: 19,
                display: "flex", alignItems: "center", justifyContent: "center" }}>{(d?.full_name ?? "?").slice(0, 1)}</div>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 800 }}>{d?.full_name ?? "…"}</div>
            <div style={{ fontSize: 12.5, color: "#6B7380", marginTop: 2, display: "flex", gap: 10, flexWrap: "wrap" }}>
              {d?.rating_count ? <span><Star size={12} /> {Number(d.rating_avg).toFixed(1)} ({d.rating_count})</span> : null}
              {d?.service_city && <span>{d.service_city}</span>}
              {d && <span>membre depuis {new Date(d.created_at).toLocaleDateString("fr-CA")}</span>}
              {d?.previous_name && <span>ancien nom : {d.previous_name}</span>}
            </div>
          </div>
          <span onClick={onClose} style={{ cursor: "pointer", color: "#8A909C", padding: 6 }}><X size={22} /></span>
        </div>

        {d && (
          <div style={{ padding: "4px 18px 18px" }}>
            <div style={{ fontSize: 12, color: full ? "#1F8A4C" : "#6B7380", fontWeight: 700, marginTop: 10 }}>
              {full ? "Accès complet" : "Vous pouvez modifier le téléphone et le véhicule."}
            </div>

            <Field label="NOM" value={f.full_name} onChange={(s) => setF({ ...f, full_name: s })} edit={full} />
            <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
              {!limited && <div style={{ flex: 1 }}><Field label="TÉLÉPHONE" value={f.phone} onChange={(s) => setF({ ...f, phone: s })} edit mode="tel" /></div>}
              {d.phone && <a href={`tel:${d.phone}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#1F8A4C", color: "#fff",
                borderRadius: 10, padding: "12px 14px", fontWeight: 800, textDecoration: "none" }}><Phone size={15} /> Appeler</a>}
            </div>
            <Field label="COURRIEL" value={f.email} onChange={(s) => setF({ ...f, email: s })} edit={full} mode="email" />

            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <Toggle full={full} on={f.verified} set={(b) => setF({ ...f, verified: b })} label="Vérifié" icon={<ShieldCheck size={16} />} />
              <Toggle full={full} on={f.blocked} set={(b) => setF({ ...f, blocked: b })} label="Bloqué" icon={<Ban size={16} />} danger />
            </div>

            <div style={{ ...lab, marginTop: 18, fontSize: 12.5, color: "#15171C" }}>OTTAWA · {ott?.ottawa ? "oui" : "non"} <span style={{ fontWeight: 600, color: "#8A909C" }}>— passe en fin de file à 19 h, sauf s'il charge</span></div>
            <div style={{ display: "flex", gap: 8 }}>
              {([[null, `Auto (${ott?.auto ? "oui" : "non"})`], [true, "Oui"], [false, "Non"]] as [boolean | null, string][]).map(([v, label]) => {
                const on = (ott?.manual ?? null) === v;
                return <span key={String(v)} onClick={() => setOttawa(v)} style={{ flex: 1, textAlign: "center", padding: "10px 0", borderRadius: 10, cursor: "pointer", fontWeight: 800, fontSize: 14,
                  border: `2px solid ${on ? "#1D4ED8" : "#D5DAE1"}`, background: on ? "#1D4ED8" : "#fff", color: on ? "#fff" : "#3A4150",
                  opacity: ottBusy ? .6 : 1, WebkitTapHighlightColor: "transparent" }}>{on ? "✓ " : ""}{label}</span>;
              })}
            </div>
            {ottMsg && <div style={{ marginTop: 7, fontSize: 13.5, fontWeight: 700, color: ottMsg.bad ? "#C62828" : "#1F8A4C" }}>{ottMsg.t}</div>}

            {work && (() => {
              const L = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"], max = Math.max(1, ...work.dow);
              const top = work.dow.map((n, i) => [n, i] as [number, number]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, 2);
              return (
                <div style={{ marginTop: 18, border: "1.5px solid #D5DAE1", borderRadius: 12, padding: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div style={{ ...lab, margin: 0, fontSize: 12.5, color: "#15171C", flex: 1 }}>TRAVAIL — QUELS JOURS</div>
                    {[30, 90, 365].map((d) => (
                      <span key={d} onClick={() => setWorkBack(d)} style={{ cursor: "pointer", fontSize: 12, fontWeight: 800, padding: "4px 9px", borderRadius: 7,
                        background: workBack === d ? "#15171C" : "#F0F1F3", color: workBack === d ? "#fff" : "#4A5260" }}>{d === 365 ? "12 mois" : `${d} j`}</span>))}
                  </div>
                  <div style={{ fontSize: 13.5, color: "#3A4150", marginTop: 6 }}>
                    <b>{work.days}</b> jour{work.days > 1 ? "s" : ""} sur une file · <b>{work.departure_days}</b> avec départ · {work.departures} départ{work.departures > 1 ? "s" : ""}
                    {top.length > 0 && <> · surtout les <b>{top.map(([, i]) => ["lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis", "dimanches"][i]).join(" et ")}</b></>}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, alignItems: "end", height: 86, marginTop: 10 }}>
                    {work.dow.map((n, i) => (
                      <div key={i} title={`${n} ${L[i].toLowerCase()}.`} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                        <span style={{ fontSize: 11.5, fontWeight: 800, color: "#15171C" }}>{n || ""}</span>
                        <div style={{ width: "70%", height: `${Math.max(n ? 6 : 2, (n / max) * 60)}px`, background: n ? "#FF8A1A" : "#E3E6EB", borderRadius: "4px 4px 0 0" }} />
                      </div>))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, borderTop: "1px solid #D5DAE1", paddingTop: 3 }}>
                    {L.map((l) => <span key={l} style={{ textAlign: "center", fontSize: 11.5, color: "#6B7380", fontWeight: 700 }}>{l}</span>)}
                  </div>
                  {work.recent && work.recent.length > 0 && (
                    <div style={{ fontSize: 12, color: "#6B7380", marginTop: 8 }}>Derniers jours : {work.recent.slice(0, 10).map((d) =>
                      new Date(d + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short" })).join(" · ")}</div>)}
                </div>);
            })()}

            {/* Clients' reviews of this driver (2026-12-10) — shows only for the principal admin / admins */}
            <DriverReviews driverId={driverId} />

            {parti.map((x) => (
              <div key={x.zone_id + x.until} style={{ marginTop: 18, border: "1.5px solid #C6282855", borderRadius: 12, padding: 12, background: "#FDF4F1" }}>
                <div style={{ ...lab, margin: 0, fontSize: 12.5, color: "#15171C" }}>PARTI — {x.zone ?? x.zone_id}</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: "#C62828", marginTop: 5 }}>
                  Ne peut pas revenir sur la file avant {new Date(x.until).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })}</div>
                <div style={{ fontSize: 13, color: "#59616E", marginTop: 3 }}>Marqué parti{x.by ? ` par ${x.by}` : ""}{x.note ? ` · ${x.note}` : ""}</div>
                {full && <span onClick={() => liftParti(x.zone_id)} style={{ ...pill("#15171C"), marginTop: 10 }}>Lever le blocage</span>}
                {partiMsg && <div style={{ marginTop: 7, fontSize: 13.5, fontWeight: 700, color: partiMsg.bad ? "#C62828" : "#1F8A4C" }}>{partiMsg.t}</div>}
              </div>))}

            {prob?.p && (() => {
              const p = prob.p; const day = (x: string) => new Date(x).toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long" });
              const tone = p.in_probation ? "#B4801F" : "#1F8A4C";
              return (
                <div style={{ marginTop: 18, border: `1.5px solid ${tone}55`, borderRadius: 12, padding: 12, background: p.in_probation ? "#FDF8EE" : "#F1FAF4" }}>
                  <div style={{ ...lab, margin: 0, fontSize: 12.5, color: "#15171C" }}>PROBATION — TIRAGE</div>
                  {(() => {
                    // Clock pie (2026-12-06): one slice per probation day, clockwise from 12 o'clock, coloured by
                    // that day — departure / at the lot / absent / today with nothing yet / to come.
                    const total = Math.max(1, p.days_total), dep = p.days_departed ?? 0, lot = p.days_at_lot ?? 0, abs = p.days_absent ?? 0;
                    const R = 50, C0 = 52;
                    const pt = (a: number) => `${C0 + R * Math.sin(a)} ${C0 - R * Math.cos(a)}`;
                    const signed = new Date(p.signed_up_at).toLocaleString("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
                    const key = (c: string) => <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: c, marginRight: 7, verticalAlign: -1 }} />;
                    return (
                      <div style={{ display: "flex", gap: 14, alignItems: "flex-start", marginTop: 10, flexWrap: "wrap" }}>
                        <div style={{ position: "relative", width: 112, height: 112, flex: "none" }}>
                          <svg width={112} height={112} viewBox="0 0 104 104">
                            {Array.from({ length: total }, (_, i) => {
                              const s0 = (i / total) * 2 * Math.PI, s1 = ((i + 1) / total) * 2 * Math.PI;
                              const KIND: Record<string, string> = { departed: "#FF8A1A", at_lot: "#FFD3A8", absent: "#B9B2A5", today_none: "#C56A08" };
                              return <path key={i} d={`M ${C0} ${C0} L ${pt(s0)} A ${R} ${R} 0 0 1 ${pt(s1)} Z`}
                                fill={KIND[(p.day_kinds ?? [])[i]] ?? "#F0EADF"} stroke="#fff" strokeWidth={1.1} />;
                            })}
                            <circle cx={C0} cy={C0} r={19} fill="#fff" />
                          </svg>
                          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>
                            <b style={{ fontSize: 17 }}>{Math.min(total, (p.day_kinds ?? []).length)}</b>
                            <span style={{ fontSize: 10, color: "#8A909C", fontWeight: 700 }}>/{total}</span>
                          </div>
                        </div>
                        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                          <div style={{ fontSize: 15, fontWeight: 800, color: tone }}>
                            {p.waived ? "Dispensé — peut tirer" : p.in_probation ? `En probation · ${p.days_left} jour${p.days_left > 1 ? "s" : ""} restant${p.days_left > 1 ? "s" : ""}` : "Terminée — peut tirer"}
                          </div>
                          <div style={{ fontSize: 13, color: "#59616E", marginTop: 3 }}>Inscrit le <b>{signed}</b></div>
                          {!p.waived && <div style={{ fontSize: 13, color: "#59616E" }}>Fin {p.shortened ? "fixée au" : "le"} <b>{day(p.ends_at)}</b></div>}
                          <div style={{ display: "grid", gap: 3, fontSize: 13, color: "#3A4150", marginTop: 8 }}>
                            <span>{key("#FF8A1A")}<b>{dep} jour{dep > 1 ? "s" : ""} avec départ</b>{p.trips ? ` · ${p.trips} voyage${p.trips > 1 ? "s" : ""}` : ""}</span>
                            <span>{key("#FFD3A8")}<b>{lot} jour{lot > 1 ? "s" : ""} au lot</b> sans départ</span>
                            <span>{key("#B9B2A5")}<b>{abs} jour{abs > 1 ? "s" : ""} absent</b></span>
                            {(p.day_kinds ?? []).slice(-1)[0] === "today_none" && <span>{key("#C56A08")}aujourd&apos;hui — rien encore</span>}
                            <span>{key("#F0EADF")}{Math.max(0, total - dep - lot - abs)} jours à venir</span>
                          </div>
                        </div>
                      </div>);
                  })()}
                  {prob.edit && (
                    <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <input type="date" value={probDate} onChange={(e) => setProbDate(e.target.value)} style={{ ...inp, width: 170, padding: "8px 10px", fontSize: 14 }} />
                      <span onClick={() => loadProb("set_end", probDate)} style={pill("#15171C")}>Finir à cette date</span>
                      {p.shortened && <span onClick={() => loadProb("default")} style={pill("#59616E")}>1 mois (défaut)</span>}
                      {p.waived
                        ? <span onClick={() => loadProb("unwaive")} style={pill("#B4801F")}>Annuler la dispense</span>
                        : <span onClick={async () => { if (await ask.confirm(`Dispenser ${d?.full_name ?? "ce chauffeur"} de la probation ? Il pourra tirer dès demain matin.`, { ok: "Dispenser" })) loadProb("waive"); }} style={pill("#1F8A4C")}>Dispenser</span>}
                    </div>)}
                  {probMsg && <div style={{ marginTop: 7, fontSize: 13.5, fontWeight: 700, color: probMsg.bad ? "#C62828" : "#1F8A4C" }}>{probMsg.t}</div>}
                </div>);
            })()}

            {full && (
              <span onClick={() => setVoyOpen(true)} style={{ ...pill("#8A5A14"), marginTop: 14 }}>
                Voyages de ce chauffeur — passagers et colis</span>)}
            {ix && (
              <div style={{ marginTop: 18, border: "1.5px solid #D5DAE1", borderRadius: 12, padding: 12 }}>
                <div style={{ ...lab, margin: 0, fontSize: 12.5, color: "#15171C" }}>INTERAC — OÙ LES PASSAGERS LE PAIENT</div>
                {!ix.mode && <div style={{ fontSize: 12.5, color: "#6B7380", marginTop: 4 }}>En ce moment les passagers paient LoadQ ; cette préférence servira quand l&apos;Interac va aux chauffeurs.</div>}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 8 }}>
                  <div><div style={lab}>COURRIEL INTERAC</div><input id="ix-email" value={ix.email} onChange={(e) => setIx({ ...ix, email: e.target.value })} inputMode="email" autoCapitalize="none" style={inp} /></div>
                  <div><div style={lab}>TÉLÉPHONE INTERAC</div><input id="ix-phone" value={ix.phone} onChange={(e) => setIx({ ...ix, phone: e.target.value })} inputMode="tel" style={inp} /></div>
                </div>
                <div style={{ fontSize: 12.5, color: "#3A4150", fontWeight: 700, margin: "10px 0 6px" }}>Envoyer aux passagers :</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {([["email", "Courriel"], ["phone", "Téléphone"], ["both", "Les deux"]] as const).map(([k, l]) => (
                    <span key={k} onClick={() => saveIx(k)} style={{ ...pill(ix.pref === k ? "#1D4ED8" : "#3A4150"), ...(ix.pref === k ? {} : { background: "#fff", color: "#3A4150" }) }}>
                      {ix.pref === k ? "✓ " : ""}{l}</span>))}
                </div>
                {!ix.pref && <div style={{ fontSize: 12.5, color: "#B45309", marginTop: 6 }}>Aucune préférence : choisissez-en une pour que l&apos;Interac lui arrive.</div>}
                {ixMsg && <div style={{ marginTop: 6, fontSize: 13.5, fontWeight: 700, color: ixMsg.bad ? "#C62828" : "#1F8A4C" }}>{ixMsg.t}</div>}
              </div>)}
            <div style={{ ...lab, marginTop: 18, fontSize: 12.5, color: "#15171C" }}>VÉHICULE</div>
            {vehs.length >= 1 && (
              <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: 4 }}>
                {vehs.map((x) => (
                  <span key={x.id} onClick={() => pickVeh(vehs, x.id)} style={{ padding: "7px 11px", borderRadius: 9, fontSize: 13, fontWeight: 700,
                    cursor: "pointer", border: `1.5px solid ${x.id === vid ? "#FF8A1A" : "#D5DAE1"}`, background: x.id === vid ? "#FFF4EA" : "#fff" }}>
                    {[x.make, x.model].filter(Boolean).join(" ") || "Véhicule"} {x.plate ? `· ${x.plate}` : ""}{x.is_active ? " ✓" : ""}
                  </span>
                ))}
              </div>
            )}
            {vid ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 10 }}>
                <Field label="MARQUE" value={v.make} onChange={(s) => setV({ ...v, make: s })} edit />
                <Field label="MODÈLE" value={v.model} onChange={(s) => setV({ ...v, model: s })} edit />
                <Field label="ANNÉE" value={v.year} onChange={(s) => setV({ ...v, year: s })} edit mode="numeric" />
                <Field label="COULEUR" value={v.color} onChange={(s) => setV({ ...v, color: s })} edit />
                <Field label="PLAQUE" value={v.plate} onChange={(s) => setV({ ...v, plate: s })} edit />
                <div>
                  <div style={lab}>PLACES (CHAUFFEUR COMPRIS)</div>
                  <Stepper value={parseInt(v.seats || "0", 10) || 0} onChange={(n) => setV({ ...v, seats: String(n) })} />
                </div>
              </div>
            ) : <div style={{ fontSize: 13.5, color: "#6B7380" }}>Aucun véhicule enregistré.</div>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              {vid && vehs.length > 1 && <span onClick={() => useCar(vid)} style={pill("#1D4ED8")}>Utiliser cette voiture pour la file</span>}
              {!adding && <span onClick={() => { setAdding(true); setVMsg(null); }} style={pill("#FF8A1A")}>+ Ajouter une voiture</span>}
            </div>
            {adding && (
              <div style={{ marginTop: 10, border: "1.5px solid #FFD2A8", background: "#FFF8F0", borderRadius: 12, padding: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 6 }}>Nouvelle voiture</div>
                <CarPicker make={nv.make} model={nv.model} color={nv.color} onChange={(n) => setNv((p) => ({ ...p, ...n }))} />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
                  <div><div style={lab}>PLAQUE</div><input value={nv.plate} onChange={(e) => setNv({ ...nv, plate: e.target.value })} placeholder="sinon provisoire" style={inp} /></div>
                  <div><div style={lab}>PLACES (CHAUFFEUR COMPRIS)</div><Stepper value={nv.seats} onChange={(n) => setNv({ ...nv, seats: n })} /></div>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 14, fontWeight: 600 }}>
                  <input type="checkbox" checked={nv.useNow} onChange={(e) => setNv({ ...nv, useNow: e.target.checked })} style={{ width: 20, height: 20 }} />
                  Utiliser cette voiture dans la file maintenant
                </label>
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <span onClick={() => setAdding(false)} style={{ ...pill("#3A4150"), background: "#fff", color: "#3A4150" }}>Annuler</span>
                  <span onClick={addCar} style={pill("#FF8A1A")}>Ajouter la voiture</span>
                </div>
              </div>
            )}
            {vMsg && <div style={{ marginTop: 8, fontSize: 13.5, fontWeight: 700, color: vMsg.bad ? "#C62828" : "#1F8A4C" }}>{vMsg.t}</div>}

            <div style={{ ...lab, marginTop: 20, fontSize: 12.5, color: "#15171C" }}>
              DOCUMENTS · {docs.filter((x) => x.status === "approved" && !x.expired).length}/{docs.length || 7} approuvés
            </div>
            <div style={{ border: "1px solid #E6E9EE", borderRadius: 12, overflow: "hidden" }}>
              {docs.map((x, i) => {
                const st = x.expired ? { t: "expiré", color: "#C62828" } : (DOC_STATUS_FR[x.status] ?? { t: x.status, color: "#6B7380" });
                const hint = DOC_KINDS.find((k) => k.type === x.doc_type)?.fr ?? x.label;
                return (
                  <label key={x.doc_type} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                    borderTop: i ? "1px solid #EEF0F3" : "none", cursor: "pointer", WebkitTapHighlightColor: "transparent" }}>
                    <input type="file" accept="image/*,application/pdf" capture="environment" style={{ display: "none" }}
                      onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value = ""; if (f) addDoc(x.doc_type, f); }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{hint}</div>
                      {x.status === "rejected" && x.notes && <div style={{ fontSize: 12, color: "#C62828" }}>{x.notes}</div>}
                      {x.expires_on && <div style={{ fontSize: 11.5, color: "#8A909C" }}>expire le {x.expires_on}</div>}
                    </div>
                    <span style={{ fontSize: 11.5, fontWeight: 800, color: st.color, textTransform: "uppercase" }}>{st.t}</span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "7px 10px", borderRadius: 9,
                      border: "1.5px solid #D5DAE1", fontSize: 12.5, fontWeight: 800, color: "#3A4150" }}>
                      <Camera size={14} /> {upFor === x.doc_type ? "…" : x.status === "missing" ? "Ajouter" : "Remplacer"}
                    </span>
                  </label>
                );
              })}
            </div>

            {msg && <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 10, fontSize: 14,
              background: msg.bad ? "#FDECEC" : "#EAF6EF", color: msg.bad ? "#991B1B" : "#1F5F3A" }}>{msg.t}</div>}

            <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
              <button onClick={onClose} style={{ flex: 1, padding: "14px 0", borderRadius: 12, border: "1.5px solid #D5DAE1",
                background: "#fff", fontWeight: 800, fontSize: 15.5, color: "#3A4150" }}>Fermer</button>
              {!limited && <button disabled={busy} onClick={save} style={{ flex: 2, padding: "14px 0", borderRadius: 12, border: 0,
                background: "#FF8A1A", color: "#fff", fontWeight: 800, fontSize: 15.5, opacity: busy ? .6 : 1 }}>
                {busy ? "…" : "Enregistrer"}</button>}
            </div>
          </div>
        )}
        {!d && msg && <div style={{ padding: 18, color: "#991B1B" }}>{msg.t}</div>}
      </div>
    </div>
  );
}
