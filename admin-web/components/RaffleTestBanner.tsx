"use client";
// Red banner while a lot's raffle is in TEST MODE (2026-12-08). On 12-06 test mode was switched on by
// mistake and Monday's raffle ran as a test: only test-list drivers could register or got the texts.
// The principal admin can switch it off from here; it also switches itself off every night at midnight.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ask } from "@/components/Ask";

type T = { zone_id: string; zone: string; since: string | null; allowed: number; can_turn_off: boolean };

export function RaffleTestBanner() {
  const [t, setT] = useState<T[]>([]);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc("loadq_raffle_test_status");
    setT(Array.isArray(data) ? data : []);
  }, []);
  useEffect(() => { load(); const iv = setInterval(load, 60_000); return () => clearInterval(iv); }, [load]);
  if (!t.length) return null;
  const off = async (z: T) => {
    if (!await ask.confirm(`Désactiver le mode test du tirage à ${z.zone} ?\nLe prochain tirage sera réel : tous les chauffeurs reçoivent le texto et le tirage remplit la file.`, { ok: "Désactiver" })) return;
    await supabase.rpc("loadq_raffle_set_test_mode", { p_zone: z.zone_id, p_enabled: false });
    load();
  };
  return (<>{t.map((z) => (
    <div key={z.zone_id} style={{ background: "#C62828", color: "#fff", padding: "10px 18px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 13.5 }}>
      <b style={{ fontSize: 14, letterSpacing: .5 }}>MODE TEST — TIRAGE {z.zone.toUpperCase()}</b>
      <span style={{ flex: "1 1 320px", opacity: .95 }}>
        {z.since ? `Depuis ${new Date(z.since).toLocaleString("fr-CA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. ` : ""}
        Seuls les {z.allowed} chauffeurs de la liste test peuvent s&apos;inscrire et reçoivent les textos ; le tirage ne remplit pas la file.
        Se désactive tout seul à minuit.
      </span>
      {z.can_turn_off && (
        <span onClick={() => off(z)} style={{ cursor: "pointer", background: "#fff", color: "#C62828", fontWeight: 800, borderRadius: 8, padding: "6px 12px" }}>
          Désactiver le mode test</span>)}
    </div>))}</>);
}
