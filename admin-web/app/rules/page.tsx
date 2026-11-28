"use client";
// LOADQ Règlement — the governance & conduct rules, one text for the tablet, the website and the
// driver app (2026-11-28). Every signed-in driver reads it; only the lead admin (Thomas) edits.
// Each save is a new version (who + when), kept forever: loadq_rules_get / _save / _history.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";
import { parse, type Block, type Span } from "@/lib/rulesMd";

type Rules = { version: number; body: string; note: string | null; edited_at: string | null; edited_by: string | null; can_edit: boolean };
type Ver = { version: number; note: string | null; edited_at: string; edited_by: string | null; body: string };

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", ORANGE = "#FF8A1A";
const when = (s: string | null) => s ? new Date(s).toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short" }) : "";

function Spans({ s }: { s: Span[] }) {
  return <>{s.map((x, i) => x.b ? <b key={i}>{x.t}</b> : x.i ? <i key={i} style={{ color: INK2 }}>{x.t}</i> : <span key={i}>{x.t}</span>)}</>;
}

function RulesView({ blocks }: { blocks: Block[] }) {
  return (
    <div style={{ fontSize: 16, lineHeight: 1.6, color: INK }}>
      {blocks.map((b, i) => {
        if (b.k === "h") {
          const size = b.level === 1 ? 24 : b.level === 2 ? 19 : 16.5;
          return <div key={i} style={{ fontSize: size, fontWeight: 800, margin: b.level === 1 ? "0 0 14px" : "26px 0 8px",
            paddingBottom: b.level === 2 ? 6 : 0, borderBottom: b.level === 2 ? `2px solid ${ORANGE}` : "none" }}><Spans s={b.text} /></div>;
        }
        if (b.k === "p") return <p key={i} style={{ margin: "8px 0" }}><Spans s={b.text} /></p>;
        if (b.k === "ul" || b.k === "ol") {
          const L = b.k === "ol" ? "ol" : "ul";
          return (
            <L key={i} style={{ margin: "8px 0", paddingLeft: b.items.some((x) => x.check !== null) ? 4 : 24, listStyle: b.items.some((x) => x.check !== null) ? "none" : undefined }}>
              {b.items.map((it, j) => (
                <li key={j} style={{ margin: "5px 0" }}>
                  {it.check !== null && it.check !== undefined && <span style={{ display: "inline-block", width: 16, height: 16, border: `2px solid ${it.check ? "#1F8A4C" : "#B8BEC8"}`,
                    background: it.check ? "#1F8A4C" : "transparent", borderRadius: 4, marginRight: 9, verticalAlign: -2 }} />}
                  <Spans s={it.text} />
                </li>
              ))}
            </L>
          );
        }
        if (b.k !== "table") return null;
        return (
          <div key={i} style={{ overflowX: "auto", margin: "12px 0", WebkitOverflowScrolling: "touch" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14.5 }}>
              <thead><tr>{b.head.map((c, j) => <th key={j} style={{ textAlign: "left", background: "#F4F5F7", padding: "9px 11px", border: `1px solid ${LINE}`, fontWeight: 800 }}><Spans s={c} /></th>)}</tr></thead>
              <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} style={{ padding: "9px 11px", border: `1px solid ${LINE}`, verticalAlign: "top" }}><Spans s={c} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

export default function RulesPage() {
  const [state, setState] = useState<"loading" | "signin" | "ready" | "error">("loading");
  const [r, setR] = useState<Rules | null>(null);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [hist, setHist] = useState<Ver[] | null>(null);
  const [peek, setPeek] = useState<Ver | null>(null);

  const load = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setState("signin"); return; }
    const { data, error } = await supabase.rpc("loadq_rules_get");
    if (error || !data?.ok) { setState(data?.error === "sign_in" ? "signin" : "error"); return; }
    setR(data); setState("ready");
  };
  useEffect(() => { load(); }, []);

  const shown = useMemo(() => parse(peek ? peek.body : edit ? draft : r?.body ?? ""), [peek, edit, draft, r]);

  const save = async () => {
    if (!r) return;
    setBusy(true);
    const { data } = await supabase.rpc("loadq_rules_save", { p_body: draft, p_note: note || null, p_base: r.version });
    setBusy(false);
    if (!data?.ok) {
      setMsg({ bad: true, t: data?.error === "stale" ? "Le règlement a été modifié entre-temps. Rechargez la page avant d'enregistrer."
        : data?.error === "lead_only" ? "Seul Thomas peut modifier le règlement." : data?.error === "empty" ? "Le texte est vide." : "Enregistrement impossible." });
      return;
    }
    setEdit(false); setNote(""); setMsg({ t: `Version ${data.version} enregistrée.` }); setHist(null);
    await load();
  };

  const openHist = async () => {
    const { data } = await supabase.rpc("loadq_rules_history", { p_limit: 50 });
    if (data?.ok) setHist(data.versions);
  };

  const btn = (bg: string, fg: string, border = bg) => ({ padding: "10px 16px", borderRadius: 10, border: `1.5px solid ${border}`, background: bg, color: fg,
    fontWeight: 800, fontSize: 14.5, cursor: "pointer", WebkitTapHighlightColor: "transparent" } as const);

  return (
    <div style={{ minHeight: "100vh", background: "#F7F7F5" }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800, fontSize: 15.5 }}>Règlement</span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <Link href="/sheet" style={{ textDecoration: "none", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</Link>
        </span>
      </div>

      <div style={{ maxWidth: 900, margin: "0 auto", padding: "18px 16px 60px" }}>
        {state === "loading" && <div style={{ color: FAINT }}>Chargement…</div>}
        {state === "signin" && <div style={{ color: INK2 }}>Connectez-vous depuis la <Link href="/sheet">feuille du jour</Link> pour lire le règlement.</div>}
        {state === "error" && <div style={{ color: "#C62828" }}>Impossible de charger le règlement.</div>}

        {state === "ready" && r && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14, fontSize: 13, color: FAINT }}>
              {peek
                ? <span style={{ color: "#B45309", fontWeight: 800 }}>Ancienne version {peek.version} · {when(peek.edited_at)} — lecture seule</span>
                : <span>Version {r.version} · mise à jour le {when(r.edited_at)}{r.edited_by ? ` par ${r.edited_by}` : ""}</span>}
              <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                {peek && <button onClick={() => setPeek(null)} style={btn("#fff", INK, LINE)}>Version actuelle</button>}
                {r.can_edit && !edit && !peek && <button onClick={openHist} style={btn("#fff", INK, LINE)}>Historique</button>}
                {r.can_edit && !edit && !peek && <button onClick={() => { setDraft(r.body); setEdit(true); setMsg(null); }} style={btn(ORANGE, "#fff")}>Modifier</button>}
              </span>
            </div>

            {msg && <div style={{ marginBottom: 14, padding: "10px 13px", borderRadius: 10, fontSize: 14,
              background: msg.bad ? "#FDECEC" : "#EAF6EF", color: msg.bad ? "#991B1B" : "#1F5F3A" }}>{msg.t}</div>}

            {hist && !edit && (
              <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, marginBottom: 16 }}>
                {hist.map((v, i) => (
                  <div key={v.version} onClick={() => { setPeek(i === 0 ? null : v); window.scrollTo(0, 0); }}
                    style={{ padding: "10px 14px", borderTop: i ? `1px solid ${LINE}` : "none", cursor: "pointer", fontSize: 14 }}>
                    <b>Version {v.version}</b> · {when(v.edited_at)}{v.edited_by ? ` · ${v.edited_by}` : ""}{v.note ? <span style={{ color: INK2 }}> — {v.note}</span> : null}
                    {i === 0 && <span style={{ color: "#1F8A4C", fontWeight: 800 }}> · actuelle</span>}
                  </div>
                ))}
              </div>
            )}

            {edit ? (
              <div style={{ display: "grid", gap: 14 }}>
                <div style={{ fontSize: 13, color: INK2, lineHeight: 1.5 }}>
                  <b>## Titre</b> pour une section · <b>**gras**</b> · <i>*italique*</i> · <b>- </b> pour une liste · <b>1. </b> liste numérotée · <b>| a | b |</b> pour un tableau
                </div>
                <textarea value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck
                  style={{ width: "100%", boxSizing: "border-box", minHeight: "55vh", padding: 14, fontSize: 14.5, lineHeight: 1.5, borderRadius: 12,
                    border: `1.5px solid ${LINE}`, fontFamily: "ui-monospace, Menlo, monospace", background: "#fff", color: INK }} />
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qui a changé (facultatif) — ex. : ajout de la règle 9.1"
                  style={{ padding: "12px 13px", fontSize: 15, borderRadius: 10, border: `1.5px solid ${LINE}` }} />
                <div style={{ display: "flex", gap: 10 }}>
                  <button onClick={() => { setEdit(false); setMsg(null); }} style={{ ...btn("#fff", INK2, LINE), flex: 1 }}>Annuler</button>
                  <button disabled={busy || draft === r.body} onClick={save} style={{ ...btn(ORANGE, "#fff"), flex: 2, opacity: busy || draft === r.body ? .55 : 1 }}>
                    {busy ? "…" : "Enregistrer une nouvelle version"}</button>
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: FAINT, marginTop: 6 }}>APERÇU</div>
                <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "20px 22px" }}><RulesView blocks={shown} /></div>
              </div>
            ) : (
              <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 14, padding: "22px 24px" }}><RulesView blocks={shown} /></div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
