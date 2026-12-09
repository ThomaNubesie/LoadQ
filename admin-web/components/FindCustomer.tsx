"use client";
// Find a client by name, phone or email, open his profile, or add a new one — no seat needed (2026-12-08).
import { useEffect, useRef, useState } from "react";
import { Search, X, UserPlus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fmtPhone } from "@/components/Contact";
import { CustomerProfile } from "@/components/CustomerProfile";

type Hit = { id: string; name: string; phone: string | null; email: string | null; trips: number; last_at: string | null };

export function FindCustomer({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState(""); const [hits, setHits] = useState<Hit[]>([]); const [searched, setSearched] = useState(false);
  const [open, setOpen] = useState<{ id: string | null; initial?: any } | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setHits([]); setSearched(false); return; }
    timer.current = setTimeout(async () => {
      const { data } = await supabase.rpc("loadq_customer_search", { p_q: q.trim(), p_limit: 15 });
      setHits(Array.isArray(data) ? data : []); setSearched(true);
    }, 170);
  }, [q]);
  const digits = q.replace(/\D/g, "");
  const newInitial = digits.length >= 7 ? { phone: q.trim() } : q.includes("@") ? { email: q.trim() } : { name: q.trim() };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,12,16,.45)", zIndex: 60, display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "8vh" }}>
      {open && <CustomerProfile id={open.id} initial={open.initial} onClose={() => setOpen(null)} onSaved={(id) => setOpen({ id })} />}
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", color: "#15171C", borderRadius: 16, width: "min(540px, 94vw)", maxHeight: "80vh", overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: "1px solid #E3E6EB" }}>
          <Search size={18} style={{ color: "#8A909C" }} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client : nom, téléphone ou courriel"
            style={{ flex: 1, border: "none", outline: "none", fontSize: 16, background: "transparent", color: "#15171C" }} />
          <span onClick={onClose} style={{ cursor: "pointer", color: "#8A909C" }}><X size={20} /></span>
        </div>
        <div onClick={() => setOpen({ id: null, initial: q.trim() ? newInitial : undefined })}
          style={{ padding: "12px 16px", borderBottom: "1px solid #F0F1F3", cursor: "pointer", display: "flex", alignItems: "center", gap: 8, color: "#1D4ED8", fontWeight: 800 }}>
          <UserPlus size={17} /> Nouveau client{q.trim() ? ` « ${q.trim()} »` : ""}
        </div>
        {hits.map((h) => (
          <div key={h.id} onClick={() => setOpen({ id: h.id })} style={{ padding: "11px 16px", borderBottom: "1px solid #F0F1F3", cursor: "pointer" }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{h.name}</div>
            <div style={{ fontSize: 13, color: "#4A5260", marginTop: 1 }}>
              {fmtPhone(h.phone)}{h.email ? ` · ${h.email}` : ""} · {h.trips} voyage{h.trips > 1 ? "s" : ""}
              {h.last_at ? ` · dernier le ${new Date(h.last_at).toLocaleDateString("fr-CA", { day: "numeric", month: "short" })}` : ""}
            </div>
          </div>))}
        {searched && hits.length === 0 && <div style={{ padding: 18, textAlign: "center", color: "#8A909C" }}>Aucun client trouvé — ajoutez-le ci-dessus.</div>}
        {!searched && <div style={{ padding: 14, fontSize: 13, color: "#8A909C" }}>Tapez au moins 2 lettres ou chiffres.</div>}
      </div>
    </div>
  );
}
