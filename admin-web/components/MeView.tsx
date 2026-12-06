"use client";
// Writer profile + history (2026-11-28; 2026-12-06: opens on top of the sheet from « écrit par », no page change). A writer sees their own name, number, roles and every
// action they took on the sheet; Thomas (lead admin) can pick any writer and see all of theirs.
// Data: loadq_writer_activity / loadq_writers_overview.
import { useEffect, useState } from "react";
import Link from "next/link";
import { LogOut } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";
import { ask, AskHost } from "@/components/Ask";
import { ClientsView } from "@/components/Clients";
import { VoyagesView } from "@/components/Voyages";

type Ev = { at: string; kind: string; driver: string | null; other: string | null; from: number | null; to: number | null;
  seats: number | null; by_code: boolean; note: string | null; dest: string | null };
type Writer = { id: string; name: string; phone: string | null; email: string | null;
  roles: { lead: boolean; writer: boolean; urgence: boolean; raffle_admin: boolean } };
type Row = { id: string; name: string; phone: string | null; actions_30d: number; last_at: string | null };

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", ORANGE = "#FF8A1A";
const KIND: Record<string, { fr: string; color: string }> = {
  add: { fr: "Ajouté à la file", color: "#2563EB" }, swap: { fr: "Échange", color: "#7C3AED" }, move: { fr: "Déplacé", color: "#7C3AED" },
  absent: { fr: "Marqué absent", color: "#B45309" }, reinsert: { fr: "Réinséré", color: "#2563EB" }, depart: { fr: "Départ (rayé)", color: "#1F8A4C" },
  urgence: { fr: "Urgence accordée", color: "#C62828" }, urgence_cancel: { fr: "Urgence annulée", color: "#8A909C" },
  seat_sold: { fr: "Place vendue", color: "#1F8A4C" }, seat_paid: { fr: "Place marquée payée", color: "#1F8A4C" },
  seat_release: { fr: "Place libérée", color: "#B45309" }, incident: { fr: "Rapport d'incident", color: "#C62828" },
  incident_sent: { fr: "Rapport envoyé", color: "#C62828" }, onboard: { fr: "Nouveau chauffeur inscrit", color: "#2563EB" },
  profile_edit: { fr: "Profil modifié", color: "#4A5260" }, doc_submit: { fr: "Document photographié", color: "#4A5260" },
  ottawa_label: { fr: "Étiquette Ottawa", color: "#1D4ED8" }, rollcall: { fr: "Mise à jour de 14 h", color: "#FF8A1A" },
  absent_1400: { fr: "Retiré à 14 h", color: "#B45309" }, ottawa_back: { fr: "Ottawa en fin de file", color: "#1D4ED8" },
};
const DOC: Record<string, string> = { drivers_license: "permis", insurance: "assurance", registration: "immatriculation",
  police_record_check: "vérif. policière", driving_record: "relevé de conduite", charges_declaration: "déclaration", safety_certificate: "certificat de sécurité" };
const fmtPhone = (p: string | null) => { const d = (p ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? "—"; };
const day = (s: string) => new Date(s).toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const time = (s: string) => new Date(s).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" });

function detail(e: Ev) {
  switch (e.kind) {
    case "swap": return `${e.driver ?? "?"} ⇄ ${e.other ?? "?"}${e.by_code ? " · avec code" : ""}`;
    case "move": return `${e.driver ?? "?"} · #${e.from ?? "?"} → #${e.to ?? "?"}${e.by_code ? " · avec code" : ""}`;
    case "absent": return `${e.driver ?? "?"}${e.from ? ` · était #${e.from}` : ""}${e.note ? ` · ${e.note}` : ""}`;
    case "reinsert": return `${e.driver ?? "?"} · au #${e.to ?? "?"}${e.by_code ? " · avec code" : ""}`;
    case "add": return `${e.driver ?? "?"}${e.to ? ` · #${e.to}` : ""}`;
    case "depart": return `${e.driver ?? "?"}${e.seats != null ? ` · ${e.seats} place(s)` : ""}`;
    case "urgence": return `${e.driver ?? "?"} · ${e.from ? `#${e.from} → ` : ""}#${e.to ?? "?"}${e.note ? ` · ${e.note}` : ""}`;
    case "seat_sold": return `${e.other ?? "passager"} dans la voiture de ${e.driver ?? "?"}${e.seats ? ` · place ${e.seats}` : ""}${e.note ? ` · ${e.note}` : ""}`;
    case "seat_paid": case "seat_release": return `${e.driver ?? "?"}${e.seats ? ` · place ${e.seats}` : ""}${e.note ? ` · ${e.note}` : ""}`;
    case "ottawa_label": return `${e.driver ?? "?"} · ${e.note ?? ""}`;
    case "rollcall": return `${e.seats ?? 0} dans la file · ${e.note ?? ""}`;
    case "absent_1400": return `${e.driver ?? "?"}${e.from ? ` · était #${e.from}` : ""}`;
    case "doc_submit": return `${e.driver ?? "?"} · ${DOC[e.note ?? ""] ?? e.note ?? ""}`;
    case "profile_edit": return `${e.driver ?? "?"}${e.note ? ` · ${e.note.replace("full_name", "nom").replace("phone", "téléphone").replace("vehicle", "véhicule").replace("verified", "vérifié").replace("blocked", "bloqué").replace("email", "courriel")}` : ""}`;
    default: return [e.driver, e.note].filter(Boolean).join(" · ");
  }
}

export function MeView({ onClose }: { onClose?: () => void }) {
  // Embedded in the sheet (2026-12-06): Clients and Voyages open on top, no page change.
  const [sub, setSub] = useState<"clients" | "voyages" | null>(null);
  const [state, setState] = useState<"loading" | "signin" | "ready" | "error">("loading");
  const [w, setW] = useState<Writer | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [canAll, setCanAll] = useState(false);
  const [list, setList] = useState<Row[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [sms, setSms] = useState<{ by_day: { day: string; kind: string; sent: number; failed: number }[]; recent: any[] } | null>(null);
  // App-link counter (2026-12-01): loadq.ca/get/passager, daily totals only. Lead only.
  const [links, setLinks] = useState<{ since: string | null; days: { day: string; visits: number; unique_visits: number; app_opens: number;
    ios: number | null; android: number | null; web: number | null }[] } | null>(null);
  // Receipt funnel (2026-12-03): sent -> MMS -> landings (link taps) -> app installed. Lead only.
  const [funnel, setFunnel] = useState<{ days: { day: string; sent: number; mms: number; adjust: number; landings: number; installs: number }[];
    customers_landed: number; customers_installed: number } | null>(null);
  const [cash, setCash] = useState<{ today_cents: number; today_count: number; days: { day: string; cents: number; count: number }[] } | null>(null);

  const load = async (who: string | null) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setState("signin"); return; }
    setMyId(session.user.id);
    const { data } = await supabase.rpc("loadq_writer_activity", { p_writer: who, p_limit: 300 });
    if (!data?.ok) { setState(data?.error === "sign_in" ? "signin" : "error"); return; }
    setW(data.writer); setEvents(data.events ?? []); setCanAll(!!data.can_see_all); setState("ready");
    const c = await supabase.rpc("loadq_writer_cash", { p_writer: who });
    setCash(c.data?.ok ? c.data : null);
    if (data.can_see_all && !sms) {
      const st = await supabase.rpc("loadq_sms_stats", { p_days: 14 });
      if (st.data?.ok) setSms(st.data);
    }
    if (data.can_see_all && !funnel) {
      const fu = await supabase.rpc("loadq_receipt_funnel", { p_days: 14 });
      if (fu.data?.ok) setFunnel(fu.data);
    }
    if (data.can_see_all && !links) {
      const lk = await supabase.rpc("loadq_link_stats", { p_days: 14 });
      if (lk.data?.ok) setLinks(lk.data);
    }
    if (data.can_see_all && !list) {
      const o = await supabase.rpc("loadq_writers_overview");
      if (o.data?.ok) setList(o.data.writers);
    }
  };
  useEffect(() => { load(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const signOut = async () => {
    if (!await ask.confirm("Se déconnecter de la tablette ?", { ok: "Se déconnecter" })) return;
    await supabase.auth.signOut({ scope: "local" }); location.href = "/sheet";
  };

  // group by day
  const days: { d: string; items: Ev[] }[] = [];
  for (const e of events) {
    const d = day(e.at);
    if (!days.length || days[days.length - 1].d !== d) days.push({ d, items: [] });
    days[days.length - 1].items.push(e);
  }
  const viewingSelf = !sel || sel === myId;

  return (
    <div style={{ minHeight: onClose ? "100%" : "100vh", background: "#F7F7F5", color: INK }}>
      {!onClose && <AskHost />}
      {sub && (
        <div style={{ position: "fixed", inset: 0, zIndex: 950, overflowY: "auto", background: "#F7F7F5" }}>
          {sub === "clients" ? <ClientsView onClose={() => setSub(null)} /> : <VoyagesView driverId={null} onClose={() => setSub(null)} />}
        </div>)}
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>{viewingSelf ? "Mon profil" : "Profil d'écrivain"}</span>
        {canAll && (onClose
          ? <span onClick={() => setSub("clients")} style={{ marginLeft: "auto", cursor: "pointer", color: "#fff", fontSize: 13.5, fontWeight: 800, padding: "7px 12px", borderRadius: 9, background: "#FF8A1A" }}>Clients</span>
          : <Link href="/sheet/clients" style={{ marginLeft: "auto", textDecoration: "none", color: "#fff", fontSize: 13.5, fontWeight: 800, padding: "7px 12px", borderRadius: 9, background: "#FF8A1A" }}>Clients</Link>)}
        {canAll && (onClose
          ? <span onClick={() => setSub("voyages")} style={{ cursor: "pointer", color: "#fff", fontSize: 13.5, fontWeight: 800, padding: "7px 12px", borderRadius: 9, background: "#8A5A14" }}>Voyages</span>
          : <Link href="/sheet/voyages" style={{ textDecoration: "none", color: "#fff", fontSize: 13.5, fontWeight: 800, padding: "7px 12px", borderRadius: 9, background: "#8A5A14" }}>Voyages</Link>)}
        {onClose
          ? <span onClick={onClose} style={{ marginLeft: canAll ? 0 : "auto", cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
          : <Link href="/sheet" style={{ marginLeft: canAll ? 0 : "auto", textDecoration: "none", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</Link>}
      </div>

      <div style={{ maxWidth: 820, margin: "0 auto", padding: "18px 16px 60px" }}>
        {state === "loading" && <div style={{ color: FAINT }}>Chargement…</div>}
        {state === "signin" && <div>Connectez-vous depuis la <Link href="/sheet">feuille du jour</Link>.</div>}
        {state === "error" && <div style={{ color: "#C62828" }}>Impossible de charger le profil.</div>}

        {state === "ready" && w && (
          <>
            {canAll && list && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
                {list.map((r) => {
                  const on = (sel ?? myId) === r.id;
                  return (
                    <span key={r.id} onClick={() => { setSel(r.id); load(r.id); }}
                      style={{ padding: "8px 12px", borderRadius: 10, cursor: "pointer", fontSize: 14, fontWeight: 700,
                        border: `1.5px solid ${on ? ORANGE : LINE}`, background: on ? "#FFF4EA" : "#fff", WebkitTapHighlightColor: "transparent" }}>
                      {r.name} <span style={{ color: FAINT, fontWeight: 600 }}>· {r.actions_30d} en 30 j</span>
                    </span>
                  );
                })}
              </div>
            )}

            <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "18px 20px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div style={{ width: 56, height: 56, borderRadius: 28, background: ORANGE, color: "#fff", fontWeight: 800, fontSize: 24,
                display: "flex", alignItems: "center", justifyContent: "center" }}>{w.name.slice(0, 1)}</div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ fontSize: 21, fontWeight: 800 }}>{w.name}</div>
                <div style={{ fontSize: 14, color: INK2, marginTop: 2 }}>{fmtPhone(w.phone)}{w.email ? ` · ${w.email}` : ""}</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                  {w.roles.lead && <Tag t="Administrateur principal" />}
                  {w.roles.writer && <Tag t="Écrivain de la feuille" />}
                  {w.roles.urgence && <Tag t="Accorde l'urgence" />}
                  {w.roles.raffle_admin && <Tag t="Admin du tirage" />}
                </div>
              </div>
              {viewingSelf && (
                <span onClick={signOut} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 800, fontSize: 14,
                  color: INK2, border: `1.5px solid ${LINE}`, borderRadius: 10, padding: "10px 14px" }}><LogOut size={16} /> Se déconnecter</span>
              )}
            </div>

            {cash && (
              <div style={{ marginTop: 14, background: cash.today_cents ? "#FFF7ED" : "#fff", border: `1px solid ${cash.today_cents ? "#FDBA74" : LINE}`, borderRadius: 14, padding: "14px 18px" }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, letterSpacing: .5 }}>COMPTANT À REMETTRE AUJOURD'HUI</span>
                  <span style={{ fontSize: 22, fontWeight: 800, marginLeft: "auto" }}>{(cash.today_cents / 100).toFixed(2).replace(".", ",")} $</span>
                  <span style={{ fontSize: 13, color: INK2 }}>{cash.today_count} place(s)</span>
                </div>
                {cash.days.length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 13, color: INK2, display: "flex", gap: 14, flexWrap: "wrap" }}>
                    {cash.days.slice(0, 10).map((d) => <span key={d.day}>{new Date(d.day + "T12:00:00").toLocaleDateString("fr-CA", { day: "numeric", month: "short" })} : <b>{(d.cents / 100).toFixed(2).replace(".", ",")} $</b></span>)}
                  </div>
                )}
              </div>
            )}

            {canAll && funnel && viewingSelf && (() => {
              const t = funnel.days.reduce((a, d) => ({ sent: a.sent + d.sent, mms: a.mms + d.mms, landings: a.landings + d.landings, installs: a.installs + d.installs }),
                { sent: 0, mms: 0, landings: 0, installs: 0 });
              const pct = (n: number) => t.sent ? ` (${Math.round(100 * n / t.sent)} %)` : "";
              return (
                <div style={{ marginTop: 14, background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "14px 18px" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, letterSpacing: .5, marginBottom: 4 }}>REÇUS · DE L&apos;ENVOI À L&apos;APP · 14 JOURS</div>
                  <div style={{ fontSize: 12.5, color: INK2, marginBottom: 10 }}>Un texto ne dit pas s&apos;il a été ouvert ; on compte donc l&apos;arrivée (le client touche le lien du reçu) puis l&apos;installation de l&apos;app.</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                    {[["Reçus envoyés", t.sent, ""], ["En MMS (carte)", t.mms, pct(t.mms)], ["Arrivées (lien touché)", t.landings, pct(t.landings)], ["App installée", t.installs, pct(t.installs)]].map(([k, v, p]) => (
                      <div key={k as string} style={{ flex: "1 1 120px", background: "#F7F7F5", borderRadius: 10, padding: "8px 12px" }}>
                        <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{v as number}<span style={{ fontSize: 13, color: INK2, fontWeight: 600 }}>{p as string}</span></div>
                        <div style={{ fontSize: 12, color: INK2, fontWeight: 700 }}>{k as string}</div>
                      </div>))}
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ borderCollapse: "collapse", fontSize: 13.5, width: "100%" }}>
                      <thead><tr>{["Jour", "Reçus", "MMS", "Arrivées", "App", "Crédit / remb."].map((h) => (
                        <th key={h} style={{ textAlign: h === "Jour" ? "left" : "right", padding: "5px 8px", borderBottom: `1px solid ${LINE}`, fontSize: 12 }}>{h}</th>))}</tr></thead>
                      <tbody>{funnel.days.map((d) => (
                        <tr key={d.day}>
                          <td style={{ padding: "5px 8px" }}>{new Date(d.day + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short" })}</td>
                          {[d.sent, d.mms, d.landings, d.installs, d.adjust].map((n, i) => (
                            <td key={i} style={{ padding: "5px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: i === 2 ? 800 : 500 }}>{n || "—"}</td>))}
                        </tr>))}</tbody>
                    </table>
                  </div>
                  <div style={{ fontSize: 12, color: FAINT, marginTop: 6 }}>Clients identifiés : {funnel.customers_landed} arrivé(s), {funnel.customers_installed} avec l&apos;app — détail par client dans « Clients ».</div>
                </div>);
            })()}

            {canAll && links && viewingSelf && (
              <div style={{ marginTop: 14, background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "14px 18px" }}>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, letterSpacing: .5, marginBottom: 4 }}>LIEN DE L&apos;APP (REÇUS ET TEXTOS) · 14 JOURS</div>
                <div style={{ fontSize: 12.5, color: INK2, marginBottom: 8 }}>loadq.ca/get/passager — visiteurs uniques par jour, et combien ont ouvert l&apos;app après l&apos;avoir installée.
                  {links.since ? ` Compté depuis le ${new Date(links.since + "T12:00:00").toLocaleDateString("fr-CA", { day: "numeric", month: "long" })}.` : ""}</div>
                {!links.days.length ? <div style={{ fontSize: 14, color: INK2 }}>Aucun clic compté pour l&apos;instant.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ borderCollapse: "collapse", fontSize: 13.5, width: "100%" }}>
                      <thead><tr>{["Jour", "Visiteurs", "iPhone", "Android", "Ordinateur", "App ouverte"].map((h) => (
                        <th key={h} style={{ textAlign: h === "Jour" ? "left" : "right", padding: "5px 8px", borderBottom: `1px solid ${LINE}`, fontSize: 12 }}>{h}</th>))}</tr></thead>
                      <tbody>{links.days.map((d) => (
                        <tr key={d.day}>
                          <td style={{ padding: "5px 8px" }}>{new Date(d.day + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short" })}</td>
                          {[d.unique_visits, d.ios ?? 0, d.android ?? 0, d.web ?? 0, d.app_opens].map((n, i) => (
                            <td key={i} style={{ padding: "5px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: i === 0 ? 800 : 500 }}>{n || "—"}</td>))}
                        </tr>))}</tbody>
                    </table>
                  </div>)}
              </div>
            )}

            {canAll && sms && viewingSelf && (() => {
              const KINDS: Record<string, string> = { interac_card: "Carte Interac", receipt: "Reçu", driver_signin: "Connexion chauffeur",
                pay_link: "Lien carte", login_code: "Code tablette", other: "Autre" };
              const days = Array.from(new Set(sms.by_day.map((r) => r.day))).slice(0, 14);
              const kinds = Array.from(new Set(sms.by_day.map((r) => r.kind)));
              const cell = (d: string, k: string) => sms.by_day.find((r) => r.day === d && r.kind === k);
              return (
                <div style={{ marginTop: 14, background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "14px 18px" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, letterSpacing: .5, marginBottom: 8 }}>TEXTOS ENVOYÉS · 14 JOURS</div>
                  {!days.length ? <div style={{ fontSize: 14, color: INK2 }}>Aucun texto enregistré pour l'instant.</div> : (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ borderCollapse: "collapse", fontSize: 13.5, width: "100%" }}>
                        <thead><tr><th style={{ textAlign: "left", padding: "5px 8px", borderBottom: `1px solid ${LINE}` }}>Jour</th>
                          {kinds.map((k) => <th key={k} style={{ textAlign: "right", padding: "5px 8px", borderBottom: `1px solid ${LINE}` }}>{KINDS[k] ?? k}</th>)}</tr></thead>
                        <tbody>{days.map((d) => (
                          <tr key={d}><td style={{ padding: "5px 8px", borderBottom: `1px solid ${LINE}` }}>{new Date(d + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short" })}</td>
                            {kinds.map((k) => { const c = cell(d, k); return <td key={k} style={{ textAlign: "right", padding: "5px 8px", borderBottom: `1px solid ${LINE}` }}>
                              {c ? <>{c.sent}{c.failed ? <span style={{ color: "#C62828" }}> ({c.failed} échec)</span> : null}</> : "—"}</td>; })}</tr>
                        ))}</tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()}

            <div style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, letterSpacing: .5, margin: "22px 0 8px" }}>
              HISTORIQUE · {events.length} action{events.length > 1 ? "s" : ""}{events.length >= 300 ? " (les 300 dernières)" : ""}
            </div>
            {!events.length && <div style={{ color: FAINT, fontSize: 14.5 }}>Aucune action enregistrée pour l'instant.</div>}
            {days.map((g) => (
              <div key={g.d} style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: INK2, margin: "10px 0 6px", textTransform: "capitalize" }}>{g.d}</div>
                <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflow: "hidden" }}>
                  {g.items.map((e, i) => {
                    const k = KIND[e.kind] ?? { fr: e.kind, color: INK2 };
                    return (
                      <div key={i} style={{ display: "flex", gap: 12, padding: "10px 14px", borderTop: i ? `1px solid ${LINE}` : "none", alignItems: "baseline" }}>
                        <span style={{ fontVariantNumeric: "tabular-nums", color: FAINT, fontSize: 13.5, minWidth: 44 }}>{time(e.at)}</span>
                        <span style={{ fontWeight: 800, color: k.color, fontSize: 14, minWidth: 150 }}>{k.fr}</span>
                        <span style={{ fontSize: 14, color: INK, flex: 1 }}>{detail(e)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function Tag({ t }: { t: string }) {
  return <span style={{ fontSize: 11.5, fontWeight: 800, color: INK2, background: "#F1F2F4", borderRadius: 6, padding: "3px 8px" }}>{t}</span>;
}
