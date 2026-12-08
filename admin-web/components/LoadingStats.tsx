"use client";
// Loading-time analysis (Thomas, 2026-12-07 — option C of the mockup): four key numbers, the typical
// week (Monday → Sunday × morning / afternoon / day) and a band of start hours, coloured from light
// (fast) to dark (slow) in one orange hue. Data: loadq_loading_times (admins only). Opens on top of
// the sheet for the line's lot. Loading time = start of loading → departure; sessions under 2 min
// (crossed off with no loading period) are left out and counted.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Wordmark } from "@/components/Brand";

const INK = "#15171C", INK2 = "#4A5260", FAINT = "#8A909C", LINE = "#E3E6EB", GRID = "#EEF0F3";
const BINS = [20, 40, 60, 90, 120];
const RAMP = ["#FFF1E3", "#FFD3A6", "#FFAE63", "#F5841C", "#C8620A", "#8A4100"];
const RAMP_L = ["<20", "20–40", "40–60", "60–90", "90–120", "120+"];
const binOf = (m: number) => { let i = 0; while (i < BINS.length && m >= BINS[i]) i++; return i; };
const fill = (m: number) => RAMP[binOf(m)];
const ink = (m: number) => (binOf(m) >= 3 ? "#fff" : INK);
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
const fmt = (m: number | null) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);
const DAYS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
// Option B's bars (2026-12-07: "add b to c"): morning blue, afternoon orange — validated pair.
const AM = "#2F6FE0", PM = "#E8730C";
const DOW3 = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

type R = { d: string; h: number; m: number; am: boolean; dow: number };   // d = YYYY-MM-DD (Toronto)

export function LoadingStats({ zone, onClose }: { zone: string; onClose: () => void }) {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<R[] | null>(null);
  const [meta, setMeta] = useState<{ zone: string | null; excluded: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; html: React.ReactNode } | null>(null);

  // Reloads by itself every 10 minutes while open (2026-12-08); also on lot or period change.
  const [tick, setTick] = useState(0);
  useEffect(() => { const iv = setInterval(() => setTick((n) => n + 1), 10 * 60_000); return () => clearInterval(iv); }, []);
  useEffect(() => {
    if (tick === 0) { setRows(null); } setErr(null);
    supabase.rpc("loadq_loading_times", { p_zone: zone, p_days: days }).then(({ data, error }) => {
      if (error || !data?.ok) return setErr(data?.error === "admin_only" ? "Réservé aux admins." : "Chargement impossible — réessayez.");
      setMeta({ zone: data.zone, excluded: Number(data.excluded ?? 0) });
      setRows((data.rows as [string, number, number][]).map(([d, h, m]) => ({ d, h, m, am: h < 12, dow: new Date(d + "T12:00:00").getDay() })));
    });
  }, [zone, days, tick]);

  const hov = (html: React.ReactNode) => ({
    onMouseMove: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, html }),
    onMouseLeave: () => setTip(null),
    onClick: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, html }),   // tablets: tap to read
  });
  const n = (k: number) => `${k} chargement${k > 1 ? "s" : ""}`;

  const r = rows ?? [];
  const am = r.filter((x) => x.am).map((x) => x.m), pm = r.filter((x) => !x.am).map((x) => x.m);
  const hours: number[] = []; if (r.length) for (let h = Math.min(6, ...r.map((x) => x.h)); h <= Math.max(21, ...r.map((x) => x.h)); h++) hours.push(h);
  const hv = hours.map((h) => { const l = r.filter((x) => x.h === h).map((x) => x.m); return { h, k: l.length, v: avg(l) }; });
  const ranked = hv.filter((o) => o.v != null && o.k >= 2).sort((a, b) => (b.v! - a.v!));
  const slow = ranked[0], fast = ranked[ranked.length - 1];

  const Cell = ({ v, k, label, w = 70, h = 34, text }: { v: number | null; k: number; label: string; w?: number; h?: number; text?: string }) =>
    v == null
      ? <td style={{ width: w, height: h, borderRadius: 5, background: "#fff", boxShadow: `inset 0 0 0 1px ${GRID}` }} />
      : <td {...hov(<><b>{label}</b><br />{fmt(v)} en moyenne<br />{n(k)}</>)}
          style={{ width: w, height: h, borderRadius: 5, background: fill(v), color: ink(v), textAlign: "center", fontWeight: 800, fontSize: 12, cursor: "default" }}>
          {text ?? fmt(v)}</td>;

  const tile = (k: string, v: string, s: string) => (
    <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: "12px 14px", background: "#fff" }}>
      <div style={{ fontSize: 11.5, fontWeight: 800, color: FAINT, letterSpacing: .4 }}>{k}</div>
      <div style={{ fontSize: 28, fontWeight: 900, marginTop: 2 }}>{v}</div>
      <div style={{ fontSize: 12, color: INK2, marginTop: 2 }}>{s}</div>
    </div>);
  const h3 = { fontSize: 12.5, fontWeight: 800, color: INK2, margin: "0 0 8px", letterSpacing: .3 } as const;

  return (
    <div style={{ minHeight: "100%", background: "#F7F7F5", color: INK }} onClick={(e) => { if (e.target === e.currentTarget) setTip(null); }}>
      <div style={{ background: INK, color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 5 }}>
        <Wordmark on={INK} size={21} />
        <span style={{ fontWeight: 800 }}>Temps de chargement</span>
        <span style={{ color: "#C9CED6", fontSize: 13 }}>{meta?.zone ?? ""}</span>
        <div style={{ display: "flex", background: "rgba(255,255,255,.08)", borderRadius: 10, padding: 3, gap: 3, marginLeft: "auto" }}>
          {[7, 30, 90].map((d) => (
            <span key={d} onClick={() => setDays(d)} style={{ padding: "6px 11px", borderRadius: 8, fontWeight: 800, fontSize: 13, cursor: "pointer",
              background: days === d ? "#fff" : "transparent", color: days === d ? INK : "#C9CED6" }}>{d} j</span>))}
        </div>
        <span onClick={onClose} style={{ cursor: "pointer", color: "#C9CED6", fontSize: 13.5, fontWeight: 700, padding: "7px 12px", borderRadius: 9, background: "rgba(255,255,255,.08)" }}>← Feuille</span>
      </div>

      <div style={{ maxWidth: 1000, margin: "0 auto", padding: "16px 16px 60px" }}>
        {err && <div style={{ color: "#C62828", fontWeight: 700 }}>{err}</div>}
        {!err && rows === null && <div style={{ color: FAINT }}>Chargement…</div>}
        {rows && rows.length === 0 && <div style={{ color: FAINT }}>Aucun chargement mesuré sur cette période.</div>}
        {rows && rows.length > 0 && (<>
          <div style={{ fontSize: 13, color: INK2, marginBottom: 12, lineHeight: 1.5 }}>
            Du début du chargement au départ de la voiture, {days} derniers jours. <b>Matin</b> = commencé avant midi.
            {meta && meta.excluded > 0 && <> {meta.excluded} départ{meta.excluded > 1 ? "s" : ""} rayé{meta.excluded > 1 ? "s" : ""} en moins de 2 min, sans chargement mesuré, mis de côté.</>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 18 }}>
            {tile("MOYENNE", fmt(avg(r.map((x) => x.m))), `${n(r.length)} mesurés`)}
            {tile("MATIN", fmt(avg(am)), `${n(am.length)} avant midi`)}
            {tile("APRÈS-MIDI", fmt(avg(pm)), `${n(pm.length)} à partir de midi`)}
            {tile("HEURE LA PLUS LENTE", slow ? `${slow.h}h` : "—",
              slow ? `${fmt(slow.v)}${fast && fast !== slow ? ` · la plus rapide : ${fast.h}h (${fmt(fast.v)})` : ""}` : "pas assez de données")}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 18, alignItems: "start" }}>
            <div>
              <div style={h3}>SEMAINE TYPE · MINUTES EN MOYENNE</div>
              <table style={{ borderCollapse: "separate", borderSpacing: 3, fontSize: 12 }}>
                <thead><tr><th />{["Matin", "Ap.-midi", "Jour"].map((t) => <th key={t} style={{ color: FAINT, fontWeight: 700 }}>{t}</th>)}</tr></thead>
                <tbody>
                  {[1, 2, 3, 4, 5, 6, 0].map((dw) => {
                    const l = r.filter((x) => x.dow === dw);
                    const parts: [string, R[]][] = [["matin", l.filter((x) => x.am)], ["après-midi", l.filter((x) => !x.am)], ["jour", l]];
                    return (
                      <tr key={dw}>
                        <th style={{ textAlign: "right", paddingRight: 8, color: INK2, fontWeight: 700 }}>{DAYS[dw]}</th>
                        {parts.map(([k, li]) => <Cell key={k} v={avg(li.map((x) => x.m))} k={li.length} label={`${DAYS[dw]} · ${k}`} />)}
                      </tr>);
                  })}
                </tbody>
              </table>
            </div>
            <div>
              <div style={h3}>HEURE DE DÉBUT · MINUTES EN MOYENNE</div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ borderCollapse: "separate", borderSpacing: 3, fontSize: 11.5 }}>
                  <thead><tr>{hv.map((o) => <th key={o.h} style={{ color: FAINT, fontWeight: 700 }}>{o.h}h</th>)}</tr></thead>
                  <tbody><tr>{hv.map((o) => <Cell key={o.h} v={o.v} k={o.k} label={`${o.h}h – ${o.h + 1}h`} w={32} h={48} text={o.v != null ? String(o.v) : undefined} />)}</tr></tbody>
                </table>
              </div>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 2, marginTop: 10 }}>
                {RAMP.map((c, i) => (
                  <div key={c} style={{ width: 46, textAlign: "center" }}>
                    <div style={{ height: 12, borderRadius: 3, background: c }} />
                    <div style={{ fontSize: 10.5, color: FAINT, whiteSpace: "nowrap", marginTop: 2 }}>{RAMP_L[i]}</div>
                  </div>))}
                <span style={{ fontSize: 11.5, color: INK2, marginLeft: 8, alignSelf: "center" }}>minutes · clair = rapide, foncé = lent</span>
              </div>
            </div>
          </div>

          {(() => {
            // ── B: each day, morning / afternoon bars ──
            const ds = [...new Set(r.map((x) => x.d))].sort();
            const per = ds.map((d) => {
              const l = r.filter((x) => x.d === d);
              const a = l.filter((x) => x.am).map((x) => x.m), p = l.filter((x) => !x.am).map((x) => x.m);
              return { d, a: avg(a), ka: a.length, p: avg(p), kp: p.length };
            });
            const top = Math.ceil(Math.max(30, ...per.flatMap((o) => [o.a ?? 0, o.p ?? 0])) / 30) * 30;
            const L = 38, H = 210, B = 32, ph = H - B - 12, slot = 34, W = Math.max(560, L + per.length * slot + 10), bw = 12;
            const y = (v: number) => 12 + ph - (v / top) * ph;
            const bar = (x: number, v: number, col: string, label: React.ReactNode, key: string) => {
              const yy = Math.min(y(v), 12 + ph - 2);
              return <path key={key} d={`M${x},${12 + ph} V${yy + 3} Q${x},${yy} ${x + 3},${yy} H${x + bw - 3} Q${x + bw},${yy} ${x + bw},${yy + 3} V${12 + ph} Z`}
                fill={col} {...hov(label)} style={{ cursor: "default" }} />;
            };
            // ── B: by start hour, coloured morning / afternoon ──
            const topH = Math.ceil(Math.max(30, ...hv.map((o) => o.v ?? 0)) / 30) * 30;
            const slotH = 38, WH = Math.max(560, L + hv.length * slotH + 10), HH = 190, phH = HH - 32 - 18, bwH = 24;
            const yH = (v: number) => 18 + phH - (v / topH) * phH;
            const ticks = (tp: number, yf: (v: number) => number, w: number) => Array.from({ length: tp / 30 + 1 }, (_, i) => i * 30).map((v) => (
              <g key={v}><line x1={L} x2={w - 6} y1={yf(v)} y2={yf(v)} stroke={GRID} />
                <text x={L - 6} y={yf(v) + 4} textAnchor="end" fontSize={10.5} fill={FAINT}>{v}</text></g>));
            const slowest = hv.filter((o) => o.v != null).sort((a, b) => b.v! - a.v!)[0];
            return (<>
              <div style={{ ...h3, marginTop: 22 }}>PAR JOUR · MATIN / APRÈS-MIDI · MINUTES EN MOYENNE</div>
              <div style={{ overflowX: "auto" }}>
                <svg width={W} height={H} style={{ display: "block" }}>
                  {ticks(top, y, W)}
                  {per.map((o, i) => {
                    const x0 = L + i * slot + slot / 2, dt = new Date(o.d + "T12:00:00");
                    return (<g key={o.d}>
                      {o.a != null && bar(x0 - bw - 1, o.a, AM, <><b>{DOW3[dt.getDay()]} {dt.getDate()} · matin</b><br />{fmt(o.a)} en moyenne<br />{n(o.ka)}</>, "a")}
                      {o.p != null && bar(x0 + 1, o.p, PM, <><b>{DOW3[dt.getDay()]} {dt.getDate()} · après-midi</b><br />{fmt(o.p)} en moyenne<br />{n(o.kp)}</>, "p")}
                      <text x={x0} y={H - 17} textAnchor="middle" fontSize={10} fill={INK2}>{dt.getDate()}</text>
                      <text x={x0} y={H - 5} textAnchor="middle" fontSize={9.5} fill={FAINT}>{DOW3[dt.getDay()]}</text>
                    </g>);
                  })}
                  <line x1={L} x2={W - 6} y1={12 + ph} y2={12 + ph} stroke="#C9CED6" />
                </svg>
              </div>
              <div style={{ ...h3, marginTop: 16 }}>PAR HEURE DE DÉBUT · MINUTES EN MOYENNE</div>
              <div style={{ overflowX: "auto" }}>
                <svg width={WH} height={HH} style={{ display: "block" }}>
                  {ticks(topH, yH, WH)}
                  {hv.map((o, i) => {
                    const x = L + i * slotH + (slotH - bwH) / 2;
                    return (<g key={o.h}>
                      {o.v != null && (() => { const yy = yH(o.v);
                        return <path d={`M${x},${18 + phH} V${yy + 4} Q${x},${yy} ${x + 4},${yy} H${x + bwH - 4} Q${x + bwH},${yy} ${x + bwH},${yy + 4} V${18 + phH} Z`}
                          fill={o.h < 12 ? AM : PM} {...hov(<><b>{o.h}h – {o.h + 1}h</b><br />{fmt(o.v)} en moyenne<br />{n(o.k)}</>)} />; })()}
                      {o === slowest && o.v != null && <text x={x + bwH / 2} y={yH(o.v) - 5} textAnchor="middle" fontSize={11} fontWeight={800} fill={INK}>{fmt(o.v)}</text>}
                      <text x={x + bwH / 2} y={HH - 8} textAnchor="middle" fontSize={10.5} fill={INK2}>{o.h}h</text>
                    </g>);
                  })}
                  <line x1={L} x2={WH - 6} y1={18 + phH} y2={18 + phH} stroke="#C9CED6" />
                </svg>
              </div>
              <div style={{ display: "flex", gap: 16, fontSize: 12, color: INK2, marginTop: 6 }}>
                <span><span style={{ display: "inline-block", width: 11, height: 11, borderRadius: 3, background: AM, marginRight: 6, verticalAlign: -1 }} />Matin (avant midi)</span>
                <span><span style={{ display: "inline-block", width: 11, height: 11, borderRadius: 3, background: PM, marginRight: 6, verticalAlign: -1 }} />Après-midi</span>
              </div>
            </>);
          })()}

          <details style={{ marginTop: 16, fontSize: 12.5, color: INK2 }}>
            <summary style={{ cursor: "pointer" }}>Voir les chiffres en tableau</summary>
            <table style={{ borderCollapse: "collapse", marginTop: 6 }}>
              <thead><tr>{["Heure", "Chargements", "Moyenne"].map((t) => <th key={t} style={{ padding: "3px 12px", textAlign: t === "Heure" ? "left" : "right", borderBottom: `1px solid ${LINE}` }}>{t}</th>)}</tr></thead>
              <tbody>{hv.filter((o) => o.k).map((o) => (
                <tr key={o.h}><td style={{ padding: "3px 12px", borderBottom: `1px solid ${GRID}` }}>{o.h}h</td>
                  <td style={{ padding: "3px 12px", textAlign: "right", borderBottom: `1px solid ${GRID}` }}>{o.k}</td>
                  <td style={{ padding: "3px 12px", textAlign: "right", borderBottom: `1px solid ${GRID}` }}>{fmt(o.v)}</td></tr>))}</tbody>
            </table>
          </details>
        </>)}
      </div>
      {tip && <div style={{ position: "fixed", left: Math.min(tip.x + 14, (typeof window !== "undefined" ? window.innerWidth : 1000) - 230), top: tip.y + 14,
        pointerEvents: "none", background: INK, color: "#fff", fontSize: 12.5, padding: "7px 10px", borderRadius: 8, lineHeight: 1.4, zIndex: 60, maxWidth: 220 }}>{tip.html}</div>}
    </div>
  );
}
