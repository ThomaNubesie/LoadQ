"use client";
// LoadQ — Registre d'incident / Incident Log, on the tablet.
//
// The paper form (Concord Express letterhead, Ottawa Vehicle-for-Hire By-law
// 2016-272) filled in at the kerb when an unlicensed car works the queue.
//
// Reached from the day sheet: the LOAD Q header carries the tabs
//   Feuille du jour · Registre d'incident
// so the writer never leaves the tablet's one app to report something.
//
// Three things the paper cannot do, and the reason this exists:
//   * the number, date, time, place and writer fill themselves — and stay
//     editable, because the form is usually written twenty minutes later
//   * photo AND video come off the tablet camera, timestamped, filed under the
//     incident instead of living in somebody's camera roll
//   * it emails itself the moment it is signed, to addresses saved once
//
// `capture="environment"` is what opens the rear camera directly on a tablet
// rather than a file browser; `accept="video/*"` on the second input is what
// makes it record instead of photograph.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { CarPicker, Chips, Label, COLOR_FR } from "@/components/CarPicker";
import {
  Camera, Video, X, Send, Save, FileDown, Plus, ShieldAlert, WifiOff, Check,
} from "lucide-react";

const C = {
  ink: "#1A1917", ink2: "#6B6863", faint: "#A8A29A", line: "#EAE4DA",
  rule: "#FF6B00", bg: "#F4F1EC", sheet: "#FFFFFF", strip: "#FBF7F3",
  green: "#1F8A55", red: "#B4431F", blue: "#2F5BA3", auto: "#F6FBF8",
};

type Media = { id: string; kind: "photo" | "video" | "screenshot"; path: string; label: string | null; taken_at: string; bytes: number | null; url?: string };
type Recip = { id: string; label: string; email: string; default_on: boolean };
type Recent = {
  id: string; incident_no: string; occurred_at: string; plate: string | null; car: string | null;
  recorded_by_name: string | null; status: string; photos: number; videos: number; sends: number;
};

const ZONE = "ottawa-universal-grocery";
const DEFAULT_LOCATION = "360, rue St Patrick, Ottawa (Ontario)";

// ── Vehicle / driver pickers (2026-11-29: "cars, models, colours, description of driver, number of
// passengers should all be selectable"). Lists follow what is actually seen at the lots
// (LoadQ fleet: Toyota/Honda ≈ 2/3, then Dodge, Hyundai, Kia, Chrysler…). "Autre" = type it.
const SEX = ["Homme", "Femme"];
const AGES = ["20–30 ans", "30–40 ans", "40–50 ans", "50 ans +"];
const MARKS = ["Barbe", "Lunettes", "Casquette", "Capuche", "Manteau foncé", "Gilet réfléchissant"];

export default function IncidentPage() {
  const [me, setMe] = useState<any>(null);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; bad?: boolean } | null>(null);

  const [id, setId] = useState<string | null>(null);
  const [f, setF] = useState<any>({
    incident_no: "", date: "", time: "", location: DEFAULT_LOCATION,
    plate: "", make: "", model: "", color: "", passengers: "", driver_desc: "",
    obs_solicitation: false, obs_cash: false, obs_hailed: false, obs_no_licence: false,
    description: "", recorded_by_name: "",
  });
  const [media, setMedia] = useState<Media[]>([]);
  const [viewing, setViewing] = useState<Media | null>(null);
  // Thumbnails: a just-taken file is shown from the tablet's own copy (instant, no network);
  // anything without one gets a short-lived signed link from the private bucket.
  useEffect(() => {
    const missing = media.filter((m) => !m.url);
    if (!missing.length) return;
    (async () => {
      for (const m of missing) {
        const { data } = await supabase.storage.from("incident-media").createSignedUrl(m.path, 3600);
        if (data?.signedUrl) setMedia((all) => all.map((x) => x.id === m.id ? { ...x, url: data.signedUrl } : x));
      }
    })();
  }, [media]);
  const [recips, setRecips] = useState<Recip[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [newMail, setNewMail] = useState("");
  const [recent, setRecent] = useState<Recent[]>([]);

  const photoIn = useRef<HTMLInputElement>(null);
  // Screenshots of the driver's Amigo / Poparide account (2026-12-19), picked from the gallery, shown in full in the report
  const shotIn = useRef<HTMLInputElement>(null);
  const [shotLabel, setShotLabel] = useState<"Amigo" | "Poparide" | "Autre">("Amigo");
  const videoIn = useRef<HTMLInputElement>(null);

  const say = (msg: string, bad = false) => {
    setToast({ msg, bad });
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 5000);
  };
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  // Plate of a LoadQ car → make / model / colour filled in (only fields still empty).
  const [plateHit, setPlateHit] = useState<string | null>(null);
  useEffect(() => {
    const plate = String(f.plate ?? "").replace(/[^A-Za-z0-9]/g, "");
    if (plate.length < 4) { setPlateHit(null); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_vehicle_by_plate", { p_plate: plate });
      if (!data?.found) { setPlateHit(null); return; }
      setF((p: any) => ({ ...p, make: p.make || data.make || "", model: p.model || data.model || "",
        color: p.color || COLOR_FR[String(data.color ?? "").toLowerCase()] || data.color || "" }));
      // 2026-12-19: the plate names the LoadQ driver whose car it is
      setPlateHit(data.driver ? `Véhicule LoadQ — chauffeur inscrit : ${data.driver}${data.active === false ? " (ancien véhicule)" : ""}. Marque, modèle et couleur remplis.`
                              : "Véhicule LoadQ reconnu — marque, modèle et couleur remplis.");
    }, 600);
    return () => clearTimeout(t);
  }, [f.plate]);
  // Driver description = sex · age · marks · free note, kept as one text in driver_desc.
  const descParts = String(f.driver_desc ?? "").split(" · ").filter(Boolean);
  const descSex = descParts.find((x) => SEX.includes(x)) ?? "";
  const descAge = descParts.find((x) => AGES.includes(x)) ?? "";
  const descMarks = (descParts.find((x) => x.split(", ").every((m) => MARKS.includes(m))) ?? "").split(", ").filter(Boolean);
  const descNote = descParts.filter((x) => !SEX.includes(x) && !AGES.includes(x) && !x.split(", ").every((m) => MARKS.includes(m))).join(" · ");
  const setDesc = (sex: string, age: string, marks: string[], note: string) =>
    set("driver_desc", [sex, age, marks.join(", "), note.replace(/ · /g, ", ")].filter((x) => x && x.trim()).join(" · "));   // note untrimmed so spaces can be typed

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  const loadRecent = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_incident_recent", { p_zone: ZONE, p_limit: 12 });
    setRecent((data ?? []) as Recent[]);
  }, []);

  // 2026-12-19 (Thomas: "an incident sent should be editable"): a recent incident opens back in the form — fields,
  // photos, videos and screenshots — so it can be corrected or completed and sent again (each send is logged).
  const [sentCount, setSentCount] = useState(0);
  const openIncident = async (rid: string) => {
    setBusy(true);
    const { data } = await supabase.rpc("loadq_incident_get", { p_id: rid });
    setBusy(false);
    if (!data?.id) return say("Impossible d'ouvrir cet incident.", true);
    setId(data.id);
    setF({
      incident_no: data.incident_no ?? "", date: data.date ?? "", time: data.time ?? "", location: data.location ?? DEFAULT_LOCATION,
      plate: data.plate ?? "", make: data.make ?? "", model: data.model ?? "", color: data.color ?? "",
      passengers: data.passengers == null ? "" : String(data.passengers), driver_desc: data.driver_desc ?? "",
      obs_solicitation: !!data.obs_solicitation, obs_cash: !!data.obs_cash, obs_hailed: !!data.obs_hailed, obs_no_licence: !!data.obs_no_licence,
      description: data.description ?? "", recorded_by_name: data.recorded_by_name ?? "",
    });
    setMedia(((data.media ?? []) as Media[]).map((m) => ({ ...m, url: undefined })));
    setSentCount((data.sends ?? []).length);
    window.scrollTo({ top: 0, behavior: "smooth" });
    say(`${data.incident_no} ouvert — modifiez, puis Enregistrer ou Envoyer.`);
  };

  // A fresh form: number, date, time, place and writer come from the server so
  // two tablets can never mint the same incident number.
  const blank = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_incident_new", { p_zone: ZONE });
    if (!data?.ok) return say(data?.error === "not_a_list_writer" ? "Vous n'avez pas le droit d'écrire ce registre." : "Impossible d'ouvrir un nouvel incident.", true);
    setId(null); setMedia([]); setSentCount(0);
    setF({
      incident_no: data.incident_no, date: data.date, time: data.time,
      location: data.default_location ?? DEFAULT_LOCATION,
      plate: "", make: "", model: "", color: "", passengers: "", driver_desc: "",
      obs_solicitation: false, obs_cash: false, obs_hailed: false, obs_no_licence: false,
      description: "", recorded_by_name: data.recorded_by_name ?? "",
    });
    const rs = (data.recipients ?? []) as Recip[];
    setRecips(rs);
    setTicked(new Set(rs.filter((r) => r.default_on).map((r) => r.email)));
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setReady(true); return; }
      const { data } = await supabase.rpc("loadq_list_writer_me");
      setMe(data);
      if (data?.can_write) { await blank(); await loadRecent(); }
      setReady(true);
    })();
  }, [blank, loadRecent]);

  // Saving before uploading is deliberate: media rows need an incident to hang
  // off, and a half-filled report should survive the tablet locking itself.
  const save = async (status?: string): Promise<string | null> => {
    setBusy(true);
    const { data } = await supabase.rpc("loadq_incident_save", {
      p_id: id, p_body: { ...f, zone_id: ZONE, ...(status ? { status } : {}) },
    });
    setBusy(false);
    if (!data?.ok) { say(data?.error === "incident_no_required" ? "Le numéro d'incident est obligatoire." : "Enregistrement impossible.", true); return null; }
    setId(data.id);
    return data.id as string;
  };

  const capture = async (kind: "photo" | "video" | "screenshot", file: File, label: string | null = null) => {
    const incId = id ?? (await save());
    if (!incId) return;
    setBusy(true);
    const ext = (file.name.split(".").pop() || (kind === "video" ? "mp4" : kind === "screenshot" ? "png" : "jpg")).toLowerCase();
    const path = `${f.incident_no}/${Date.now()}-${kind}.${ext}`;
    const up = await supabase.storage.from("incident-media").upload(path, file, {
      contentType: file.type || (kind === "video" ? "video/mp4" : "image/jpeg"), upsert: false,
    });
    if (up.error) {
      setBusy(false);
      // 50 MB is the project's storage ceiling, and a long clip blows past it.
      return say(/exceed|too large|413/i.test(up.error.message)
        ? "Fichier trop lourd (max 50 Mo) — filmez plus court."
        : `Téléversement impossible : ${up.error.message}`, true);
    }
    const { data } = await supabase.rpc("loadq_incident_media_add", {
      p_incident: incId, p_kind: kind, p_path: path, p_label: label,
      p_bytes: file.size, p_mime: file.type || null, p_taken_at: new Date().toISOString(),
    });
    setBusy(false);
    if (!data?.ok) return say("Fichier téléversé mais non enregistré.", true);
    setMedia((m) => [...m, { id: data.id, kind, path, label, taken_at: new Date().toISOString(), bytes: file.size, url: URL.createObjectURL(file) }]);
    if (kind === "photo") readVehicle(path);
  };

  // 2026-12-19 (Thomas: "could the picture fill out the vehicle info?"): the photo is read (plate, make, model, colour,
  // people getting in) and only the boxes still EMPTY are filled — never what the writer typed. Silent if it fails.
  const fRef = useRef<any>(f); fRef.current = f;
  const readVehicle = async (path: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      say("Lecture de la photo…");
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/loadq-incident-read`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ path }),
      });
      const v = await res.json().catch(() => null);
      if (!v?.ok) { setToast(null); return; }
      const cur = fRef.current, fills: Record<string, string> = {}, got: string[] = [];
      const fill = (k: string, val: any, label: string) => { if (val != null && val !== "" && !String(cur[k] ?? "").trim()) { fills[k] = String(val); got.push(label); } };
      fill("plate", v.plate, "plaque"); fill("make", v.make, "marque"); fill("model", v.model, "modèle");
      fill("color", v.color ? (COLOR_FR[String(v.color).toLowerCase()] ?? v.color) : null, "couleur");
      fill("passengers", v.passengers, "passagers");
      if (got.length) setF((p: any) => { const n = { ...p }; for (const [k, val] of Object.entries(fills)) if (!String(p[k] ?? "").trim()) n[k] = val; return n; });
      say(got.length ? `Lu sur la photo : ${got.join(", ")} — vérifiez avant d'envoyer.` : "Rien de lisible sur la photo — remplissez à la main.");
    } catch { /* the form works as before */ }
  };

  const addRecipient = async () => {
    const email = newMail.trim();
    if (!email) return;
    const { data } = await supabase.rpc("loadq_incident_recipient_add", { p_label: "", p_email: email, p_save: true });
    if (!data?.ok) return say(data?.error === "invalid_email" ? "Adresse courriel invalide." : "Impossible d'ajouter.", true);
    const { data: rs } = await supabase.rpc("loadq_incident_recipients");
    setRecips((rs ?? []) as Recip[]);
    setTicked((s) => new Set([...s, data.email]));
    setNewMail("");
  };

  const send = async () => {
    const to = [...ticked];
    if (!to.length) return say("Cochez au moins un destinataire.", true);
    // 2026-12-19 (Thomas: plate, model, number of clients missing from the sent report): always save what is on the
    // screen before sending. It used to send the last saved copy — made when the first photo went in — so anything
    // typed after the photo (plate, passengers…) never reached the email.
    const incId = await save("filed");
    if (!incId) return;
    setBusy(true);
    const { data: { session } } = await supabase.auth.getSession();
    let ok = false, detail = "";
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/loadq-incident-send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ incident_id: incId, to }),
      });
      const j = await res.json();
      ok = !!j.ok; detail = j.detail ?? j.error ?? "";
    } catch (e) { detail = String(e); }
    // Logged from here, as the writer, so the record names a person and not the
    // service key that actually posted the mail.
    await supabase.rpc("loadq_incident_send_log", { p_incident: incId, p_to: to, p_ok: ok, p_detail: detail.slice(0, 300) });
    setBusy(false);
    if (ok) setSentCount((c) => c + 1);
    say(ok ? `Envoyé à ${to.length} destinataire${to.length > 1 ? "s" : ""}.` : "Envoi échoué — l'incident reste enregistré.", !ok);
    loadRecent();
  };

  if (!ready) return <Center>Chargement…</Center>;
  if (!me) return <Center>Connectez-vous depuis la feuille du jour.</Center>;
  if (!me.can_write) return <Center>Ce compte ne peut pas écrire ce registre.</Center>;

  // Called as {Field({...})}, never <Field/>: see the note where they are used.
  const Field = ({ k, fr, en, auto, mono, wide }: any) => (
    <div style={{ gridColumn: wide ? "1 / -1" : undefined }}>
      <div style={{ position: "relative", fontSize: 11, fontWeight: 800 }}>
        {fr}<span style={{ display: "block", fontWeight: 500, fontSize: 10, color: C.faint, marginTop: 1 }}>{en}</span>
        {auto && <span style={{ position: "absolute", right: 0, top: 0, fontSize: 9, fontWeight: 700, color: "#1F7A4D", background: "#EAF6F0", border: "1px solid #CFE8DC", borderRadius: 20, padding: "2px 8px" }}>auto · modifiable</span>}
      </div>
      <input value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)}
        style={{ width: "100%", marginTop: 7, border: 0, borderBottom: `1px solid #D9CFC0`, background: auto ? C.auto : "transparent", fontSize: 16, padding: "6px 4px", outline: "none", fontFamily: mono ? "ui-monospace,Menlo,monospace" : undefined, letterSpacing: mono ? 1 : undefined }} />
    </div>
  );
  const ObsCheck = ({ k, fr, en }: any) => (
    <div onClick={() => set(k, !f[k])} style={{ display: "flex", gap: 11, alignItems: "flex-start", fontSize: 13.5, cursor: "pointer" }}>
      <div style={{ width: 26, height: 26, borderRadius: 5, flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", border: `1.5px solid ${f[k] ? C.green : "#C9BDA9"}`, background: f[k] ? C.green : "transparent" }}>{f[k] ? <Check size={16} /> : null}</div>
      <div><b>{fr}</b><div style={{ fontSize: 11, color: C.faint }}>{en}</div></div>
    </div>
  );

  return (
    <div style={{ background: C.bg, minHeight: "100vh", padding: 12, fontFamily: "-apple-system,Inter,Segoe UI,Roboto,sans-serif", color: C.ink }}>
      <div style={{ maxWidth: 1000, margin: "0 auto", background: C.sheet, borderRadius: 14, overflow: "hidden", boxShadow: "0 8px 30px rgba(0,0,0,.10)" }}>

        <div style={{ background: "#0B0C0F", color: C.rule, padding: "13px 18px", display: "flex", alignItems: "center", gap: 14 }}>
          <b style={{ fontSize: 19 }}>LOAD Q</b>
          <Link href="/sheet" style={{ textDecoration: "none", padding: "7px 13px", borderRadius: 9, fontSize: 13.5, fontWeight: 700, color: "#8A909C" }}>Feuille du jour</Link>
          <span style={{ padding: "7px 13px", borderRadius: 9, fontSize: 13.5, fontWeight: 700, background: "rgba(249,115,22,.18)" }}>Registre d'incident</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 13, alignItems: "center", fontSize: 13, color: "#8A909C" }}>
            {!online && <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#fff" }}><WifiOff size={14} /> hors ligne</span>}
            <span onClick={blank} style={{ cursor: "pointer", color: C.rule, fontWeight: 800 }}>+ Nouvel incident</span>
          </span>
        </div>

        <div style={{ padding: "16px 20px", background: "#0F0A00", color: "#FFF8F0", borderBottom: `3px solid ${C.rule}`, display: "flex" }}>
          <div><div style={{ fontSize: 18, fontWeight: 800 }}>CONCORD EXPRESS CO. INC.</div>
            <div style={{ fontSize: 11, color: "#CC9966", marginTop: 4 }}>ConcordXpress · LoadQ · Kolis&nbsp;&nbsp;&nbsp;&nbsp;Ottawa (Ontario)</div></div>
          <div style={{ marginLeft: "auto", textAlign: "right" }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: C.rule }}>REGISTRE D'INCIDENT</div>
            <div style={{ fontSize: 11, letterSpacing: 1, marginTop: 4 }}>INCIDENT LOG</div></div>
        </div>
        <div style={{ padding: "9px 20px", background: C.strip, borderBottom: `1px solid ${C.line}`, fontSize: 11.5, color: "#8A6A44" }}>
          Sollicitation / prise en charge par un chauffeur sans permis — Solicitation / pickup by an unlicensed driver
        </div>

        {!online && (
          <div style={{ background: "#FDF4F1", padding: "10px 20px", fontSize: 13.5, color: C.red, display: "flex", gap: 9, alignItems: "center" }}>
            <ShieldAlert size={16} /> Hors ligne — photos et envoi impossibles. Notez sur papier.
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: "18px 24px", padding: "18px 20px" }}>
          {Field({ k: "incident_no", fr: "N° d'incident", en: "Incident No.", auto: true, mono: true })}
          {Field({ k: "date", fr: "Date", en: "Date (AAAA-MM-JJ)", auto: true, mono: true })}
          {Field({ k: "time", fr: "Heure", en: "Time", auto: true, mono: true })}
          {Field({ k: "location", fr: "Lieu", en: "Location", auto: true, wide: true })}
        </div>

        {sentCount > 0 && (
          <div style={{ padding: "10px 20px", background: "#EAF1FB", borderTop: `1px solid ${C.line}`, fontSize: 13, color: "#1D4ED8", fontWeight: 700 }}>
            Incident déjà envoyé ×{sentCount} — vos changements sont enregistrés avec « Enregistrer » ; « Envoyer » expédie la version corrigée.
          </div>)}
        <SecBar>VÉHICULE / VEHICLE</SecBar>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: "18px 24px", padding: "18px 20px" }}>
          {Field({ k: "plate", fr: "N° de plaque", en: "Licence plate", mono: true })}
          <div style={{ gridColumn: "2 / -1", alignSelf: "end", fontSize: 12.5, color: "#1F7A4D", fontWeight: 700 }}>{plateHit ?? ""}</div>

          <div style={{ gridColumn: "1 / -1" }}>
            <CarPicker make={f.make ?? ""} model={f.model ?? ""} color={f.color ?? ""}
              onChange={(n) => setF((p: any) => ({ ...p, ...n }))} />
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <Label fr="Nb de passagers" en="No. of passengers" />
            <Chips options={["0", "1", "2", "3", "4", "5", "6", "7", "8"]} value={String(f.passengers ?? "")} onPick={(o) => set("passengers", f.passengers === o ? "" : o)} />
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <Label fr="Description du chauffeur" en="Driver description" />
            <Chips options={SEX} value={descSex} onPick={(o) => setDesc(descSex === o ? "" : o, descAge, descMarks, descNote)} />
            <Chips options={AGES} value={descAge} onPick={(o) => setDesc(descSex, descAge === o ? "" : o, descMarks, descNote)} />
            <Chips options={MARKS} value={descMarks} multi
              onPick={(o) => setDesc(descSex, descAge, descMarks.includes(o) ? descMarks.filter((m) => m !== o) : [...descMarks, o], descNote)} />
            <input value={descNote} onChange={(e) => setDesc(descSex, descAge, descMarks, e.target.value)} placeholder="Autre détail (facultatif)…"
              style={{ marginTop: 8, width: "100%", border: 0, borderBottom: "1px solid #D9CFC0", fontSize: 16, padding: "6px 4px", outline: "none" }} />
          </div>
        </div>

        <SecBar>OBSERVATIONS (cocher / check all that apply)</SecBar>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px 24px", padding: "16px 20px 6px" }}>
          {ObsCheck({ k: "obs_solicitation", fr: "Sollicitation au trottoir", en: "Curb / on-street solicitation" })}
          {ObsCheck({ k: "obs_cash", fr: "Paiement comptant observé", en: "Cash payment observed" })}
          {ObsCheck({ k: "obs_hailed", fr: "Passager hélé dans la rue", en: "Passenger hailed in the street" })}
          {ObsCheck({ k: "obs_no_licence", fr: "Aucun permis / identification visible", en: "No visible licence / ID" })}
        </div>

        <div style={{ padding: "12px 20px 0", fontSize: 11, fontWeight: 800 }}>Description de l'incident
          <span style={{ display: "block", fontWeight: 500, fontSize: 10, color: C.faint }}>Description of the incident</span></div>
        <textarea value={f.description} onChange={(e) => set("description", e.target.value)} rows={4}
          style={{ margin: "8px 20px 0", width: "calc(100% - 40px)", border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 14px", fontSize: 14.5, lineHeight: 1.6, background: "#FDFCFA", outline: "none", resize: "vertical", fontFamily: "inherit" }} />

        <div style={{ padding: "16px 20px 0", fontSize: 11, fontWeight: 800 }}>Captures du compte Amigo / Poparide
          <span style={{ display: "block", fontWeight: 500, fontSize: 10, color: C.faint }}>Screenshots of the driver's Amigo / Poparide account — shown in full in the report</span></div>
        <input ref={shotIn} type="file" accept="image/*" multiple style={{ display: "none" }}
          onChange={async (e) => { const xs = Array.from(e.target.files ?? []); e.currentTarget.value = ""; for (const x of xs) await capture("screenshot", x, shotLabel); }} />
        <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 20px 0", flexWrap: "wrap" }}>
          <Chips options={["Amigo", "Poparide", "Autre"]} value={shotLabel} onPick={(o) => setShotLabel(o as any)} />
          <Btn onClick={() => shotIn.current?.click()} bg="#0B0C0F" disabled={busy || !online}>+ Ajouter des captures ({shotLabel})</Btn>
        </div>
        {media.some((m) => m.kind === "screenshot") && (
          <div style={{ display: "flex", gap: 12, padding: "12px 20px 0", flexWrap: "wrap" }}>
            {media.filter((m) => m.kind === "screenshot").map((m) => (
              <div key={m.id} onClick={() => setViewing(m)} title="Toucher pour agrandir"
                style={{ width: 150, borderRadius: 10, border: `1px solid ${C.line}`, background: "#F3EFE8", overflow: "hidden", cursor: "pointer" }}>
                {m.url && <img src={m.url} alt="" style={{ display: "block", width: "100%", height: 200, objectFit: "contain", background: "#fff" }} />}
                <div style={{ fontSize: 11.5, fontWeight: 800, padding: "5px 8px" }}>{m.label ?? "Capture"}</div>
              </div>))}
          </div>)}

        <SecBar top>PREUVE PHOTO / VIDÉO — PHOTO / VIDEO EVIDENCE</SecBar>
        <input ref={photoIn} type="file" accept="image/*" capture="environment" style={{ display: "none" }}
          onChange={(e) => { const x = e.target.files?.[0]; if (x) capture("photo", x); e.currentTarget.value = ""; }} />
        <input ref={videoIn} type="file" accept="video/*" capture="environment" style={{ display: "none" }}
          onChange={(e) => { const x = e.target.files?.[0]; if (x) capture("video", x); e.currentTarget.value = ""; }} />
        <div style={{ display: "flex", gap: 13, padding: "16px 20px 0", flexWrap: "wrap" }}>
          <Shot onClick={() => photoIn.current?.click()} bg="#0B0C0F" icon={<Camera size={28} />}
            t="Prendre une photo" s="Caméra arrière · horodatée" disabled={!online} />
          <Shot onClick={() => videoIn.current?.click()} bg={C.red} icon={<Video size={28} />}
            t="Enregistrer une vidéo" s="Max 50 Mo · filmez court" disabled={!online} />
          {media.filter((m) => m.kind !== "screenshot").map((m) => (
            <div key={m.id} onClick={() => setViewing(m)} title="Toucher pour agrandir"
              style={{ width: 146, height: 110, borderRadius: 10, border: `1px solid ${C.line}`, background: m.kind === "video" ? "#332f2a" : "#E7E1D6", position: "relative", overflow: "hidden", cursor: "pointer", WebkitTapHighlightColor: "transparent" }}>
              {m.url && m.kind === "photo" && <img src={m.url} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
              {m.url && m.kind === "video" && <video src={m.url + "#t=0.1"} muted playsInline preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
              {m.kind === "video" && <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <div style={{ width: 38, height: 38, borderRadius: 19, background: "rgba(0,0,0,.55)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <div style={{ width: 0, height: 0, borderTop: "8px solid transparent", borderBottom: "8px solid transparent", borderLeft: "13px solid #fff", marginLeft: 3 }} /></div></div>}
              {m.kind === "video" && <div style={{ position: "absolute", top: 6, left: 6, background: C.red, color: "#fff", fontSize: 9, fontWeight: 800, borderRadius: 4, padding: "2px 6px" }}>VIDÉO</div>}
              <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,.62)", color: "#fff", fontSize: 9.5, padding: "4px 6px" }}>
                {new Date(m.taken_at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                <br />{m.path.split("/").pop()}
              </div>
            </div>
          ))}
        </div>

        {viewing && (
          <div onClick={() => setViewing(null)} style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,.92)",
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: "100%", maxHeight: "82vh", display: "flex" }}>
              {!viewing.url ? <div style={{ color: "#fff" }}>Chargement…</div>
                : viewing.kind !== "video"
                  ? <img src={viewing.url} alt="" style={{ maxWidth: "100%", maxHeight: "82vh", objectFit: "contain", borderRadius: 8 }} />
                  : <video src={viewing.url} controls autoPlay playsInline style={{ maxWidth: "100%", maxHeight: "82vh", borderRadius: 8, background: "#000" }} />}
            </div>
            <div style={{ color: "#ddd", fontSize: 13.5, marginTop: 12 }}>
              {viewing.kind === "video" ? "Vidéo" : viewing.kind === "screenshot" ? `Capture ${viewing.label ?? ""}` : "Photo"} · {new Date(viewing.taken_at).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              {viewing.bytes ? ` · ${(viewing.bytes / 1048576).toFixed(1)} Mo` : ""}
            </div>
            <div onClick={() => setViewing(null)} style={{ marginTop: 14, background: "#fff", color: "#111", borderRadius: 10, padding: "11px 26px", fontWeight: 800, cursor: "pointer" }}>Fermer</div>
          </div>
        )}

        <SecBar top>ENVOI — SEND</SecBar>
        <div style={{ margin: "14px 20px 0", background: "#F4F7FB", border: "1px solid #DCE5F0", borderRadius: 12, padding: "15px 17px" }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: C.blue }}>DESTINATAIRES ENREGISTRÉS · SAVED RECIPIENTS</div>
          <div style={{ display: "flex", gap: 9, flexWrap: "wrap", marginTop: 12 }}>
            {recips.map((r) => {
              const on = ticked.has(r.email);
              return (
                <div key={r.id} onClick={() => setTicked((s) => { const n = new Set(s); on ? n.delete(r.email) : n.add(r.email); return n; })}
                  style={{ display: "flex", alignItems: "center", gap: 8, background: "#fff", border: "1px solid #CFDCEC", borderRadius: 22, padding: "7px 13px", fontSize: 13, cursor: "pointer", WebkitTapHighlightColor: "transparent", userSelect: "none" }}>
                  <span style={{ width: 18, height: 18, minWidth: 18, flexShrink: 0, boxSizing: "border-box", lineHeight: 0, borderRadius: 4, border: `1.5px solid ${on ? C.blue : "#A9BFD8"}`, background: on ? C.blue : "transparent", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff" }}>{on ? <Check size={12} /> : null}</span>
                  <b>{r.label}</b><span style={{ color: C.ink2, fontSize: 11.5 }}>{r.email}</span>
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 13 }}>
            <input value={newMail} onChange={(e) => setNewMail(e.target.value)} placeholder="Ajouter un courriel…"
              style={{ flex: 1, background: "#fff", border: "1px solid #CFDCEC", borderRadius: 10, padding: "11px 14px", fontSize: 14, outline: "none" }} />
            <span onClick={addRecipient} style={{ background: C.blue, color: "#fff", borderRadius: 10, padding: "11px 17px", fontWeight: 800, fontSize: 13.5, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}><Plus size={15} /> Ajouter</span>
          </div>
          <div style={{ marginTop: 11, fontSize: 11.5, color: "#6B7E96" }}>
            L'envoi part immédiatement : le rapport bilingue, les photos en pièce jointe et un lien sécurisé (7 jours) pour chaque fichier, vidéo comprise. Chaque envoi est consigné.
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, padding: "18px 20px 0" }}>
          {Field({ k: "recorded_by_name", fr: "Consigné par (nom)", en: "Recorded by (name)", auto: true })}
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "18px 20px", borderTop: `1px solid ${C.line}`, marginTop: 14, flexWrap: "wrap" }}>
          <Btn onClick={() => save().then((x) => x && say("Incident enregistré."))} bg="#0B0C0F" disabled={busy || !online}><Save size={16} /> Enregistrer</Btn>
          <Btn onClick={send} bg={C.blue} disabled={busy || !online}><Send size={16} /> Envoyer maintenant ({ticked.size})</Btn>
          <Btn onClick={() => window.print()} bg="#fff" fg={C.ink2} border><FileDown size={16} /> Imprimer / PDF</Btn>
        </div>

        <div style={{ padding: "13px 20px", background: C.strip, borderTop: `1px solid ${C.line}`, fontSize: 10.5, color: C.faint, lineHeight: 1.65 }}>
          Règlement sur les véhicules de location d'Ottawa n° 2016-272 — Ottawa Vehicle-for-Hire By-law No. 2016-272<br />
          Seuls les taxis autorisés peuvent héler dans la rue ou accepter du comptant. Only licensed taxis may accept street hails or cash.<br />
          Plaintes / Complaints — Services des règlements municipaux (BLRS), Ville d'Ottawa : 613-580-2424 · 311
        </div>

        {recent.length > 0 && (
          <div style={{ padding: "14px 20px", background: C.strip, borderTop: `1px solid ${C.line}`, fontSize: 13.5 }}>
            <b>Incidents récents</b> <span style={{ color: C.faint }}>— {DEFAULT_LOCATION}</span>
            {recent.map((r) => (
              <div key={r.id} onClick={() => openIncident(r.id)} title="Ouvrir pour modifier"
                style={{ display: "flex", gap: 13, alignItems: "center", padding: "9px 6px", borderTop: `1px solid #F1ECE3`, fontSize: 13, cursor: "pointer",
                         background: r.id === id ? "#FFF1E2" : "transparent", borderRadius: 6 }}>
                <span style={{ fontSize: 9.5, fontWeight: 800, color: "#fff", background: C.ink2, borderRadius: 5, padding: "2px 7px" }}>{r.incident_no}</span>
                <span>{new Date(r.occurred_at).toLocaleString("fr-CA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · <b>{r.plate ?? "—"}</b> {r.car}</span>
                <span style={{ color: C.faint }}>{r.photos} photo{r.photos > 1 ? "s" : ""}{r.videos ? ` · ${r.videos} vidéo${r.videos > 1 ? "s" : ""}` : ""}</span>
                {r.sends > 0
                  ? <span style={{ fontSize: 9.5, fontWeight: 800, color: "#fff", background: C.blue, borderRadius: 5, padding: "2px 7px" }}>ENVOYÉ ×{r.sends}</span>
                  : <span style={{ color: C.red, fontWeight: 700 }}>non envoyé</span>}
                <span style={{ marginLeft: "auto", color: C.faint }}>{r.recorded_by_name}</span>
                <span style={{ fontWeight: 800, color: "#B85A00" }}>Modifier ›</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {toast && (
        <div style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: 20, background: toast.bad ? C.red : C.ink, color: "#fff", borderRadius: 11, padding: "13px 17px", fontSize: 14.5, boxShadow: "0 10px 30px rgba(0,0,0,.3)", zIndex: 50 }}>{toast.msg}</div>
      )}
    </div>
  );
}

function SecBar({ children, top }: any) {
  return <div style={{ margin: top ? "18px 20px 0" : "4px 20px 0", background: "#FF6B00", color: "#0F0A00", fontSize: 11.5, fontWeight: 800, padding: "6px 12px", borderRadius: 5 }}>{children}</div>;
}
function Shot({ onClick, bg, icon, t, s, disabled }: any) {
  return (
    <div onClick={disabled ? undefined : onClick}
      style={{ width: 172, background: bg, borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 7, padding: "18px 14px", color: "#fff", textAlign: "center", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? .5 : 1 }}>
      {icon}<div style={{ fontSize: 14, fontWeight: 800 }}>{t}</div>
      <div style={{ fontSize: 10.5, opacity: .75, lineHeight: 1.45 }}>{s}</div>
    </div>
  );
}
function Btn({ children, onClick, bg, fg, border, disabled }: any) {
  return <span onClick={disabled ? undefined : onClick}
    style={{ background: bg, color: fg ?? "#fff", border: border ? "1px solid #EAE4DA" : 0, borderRadius: 11, padding: "13px 20px", fontWeight: 800, fontSize: 14.5, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? .5 : 1, display: "inline-flex", alignItems: "center", gap: 8 }}>{children}</span>;
}
function Center({ children }: any) {
  return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "#6B6863", fontFamily: "-apple-system,Inter,sans-serif" }}>{children}</div>;
}
