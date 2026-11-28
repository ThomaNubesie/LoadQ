"use client";
// On-page replacements for window.confirm / window.prompt.
//
// Why: on the iPad Air 2 (iPadOS 15), the sheet runs as a home-screen web app, and there the
// browser's own confirm()/prompt() dialogs can be suppressed — the call returns false/null at
// once, so "Libérer" and friends silently did nothing (2026-11-28: a seat stayed "awaiting"
// after Thomas tapped Libérer; the release RPC was never called). These dialogs are ordinary
// page elements, so they always show.
//
// Usage: mount <AskHost /> once, then `await ask.confirm("…")` / `await ask.prompt("…")`
// anywhere — same return values as the browser versions (boolean / string | null).
import { useEffect, useRef, useState } from "react";

type Req =
  | { kind: "confirm"; text: string; danger?: boolean; ok?: string; resolve: (v: boolean) => void }
  | { kind: "prompt"; text: string; def?: string; numeric?: boolean; ok?: string; resolve: (v: string | null) => void };

let push: ((r: Req) => void) | null = null;

export const ask = {
  confirm(text: string, opts: { danger?: boolean; ok?: string } = {}): Promise<boolean> {
    return new Promise((resolve) => {
      if (!push) return resolve(window.confirm(text));   // host not mounted: fall back
      push({ kind: "confirm", text, ...opts, resolve });
    });
  },
  prompt(text: string, opts: { def?: string; numeric?: boolean; ok?: string } = {}): Promise<string | null> {
    return new Promise((resolve) => {
      if (!push) return resolve(window.prompt(text, opts.def));
      push({ kind: "prompt", text, ...opts, resolve });
    });
  },
};

export function AskHost() {
  const [q, setQ] = useState<Req[]>([]);
  const [val, setVal] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    push = (r) => setQ((s) => [...s, r]);
    return () => { push = null; };
  }, []);
  const cur = q[0];
  useEffect(() => {
    if (cur?.kind === "prompt") { setVal(cur.def ?? ""); setTimeout(() => input.current?.focus(), 50); }
  }, [cur]);
  if (!cur) return null;

  const done = (v: boolean | string | null) => {
    (cur.resolve as (x: any) => void)(v);
    setQ((s) => s.slice(1));
  };
  const cancel = () => done(cur.kind === "confirm" ? false : null);
  const ok = () => done(cur.kind === "confirm" ? true : val);

  const btn = (bg: string, fg: string, border = bg) => ({
    flex: 1, padding: "14px 0", borderRadius: 12, border: `1.5px solid ${border}`, background: bg, color: fg,
    fontSize: 16, fontWeight: 800, cursor: "pointer", WebkitTapHighlightColor: "transparent",
  } as const);

  return (
    <div onClick={cancel} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.5)",
      display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", color: "#15171C", borderRadius: 16,
        width: "min(460px, 100%)", padding: "20px 20px 16px", boxShadow: "0 20px 60px rgba(0,0,0,.35)" }}>
        <div style={{ fontSize: 16, lineHeight: 1.45, whiteSpace: "pre-line", fontWeight: 600 }}>{cur.text}</div>
        {cur.kind === "prompt" && (
          <input ref={input} value={val} onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") ok(); }}
            inputMode={cur.numeric ? "numeric" : "text"}
            style={{ width: "100%", boxSizing: "border-box", marginTop: 14, padding: "12px 13px", fontSize: 17,
              borderRadius: 10, border: "1.5px solid #CBD2DC", outline: "none" }} />
        )}
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          <button onClick={cancel} style={btn("#fff", "#3A4150", "#CBD2DC")}>Annuler</button>
          <button onClick={ok} style={cur.kind === "confirm" && cur.danger ? btn("#C62828", "#fff") : btn("#15171C", "#fff")}>
            {cur.ok ?? "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Drop-in for window.prompt(text, default).
export const askPrompt = (text: string, def?: string) => ask.prompt(text, { def });
