// Red banner while a lot's raffle is in TEST MODE (2026-12-08) — raffle admins only (the server returns []
// to everyone else). On 12-06 test mode was switched on by mistake and Monday's raffle ran as a test.
// The principal admin can switch it off here; it also switches itself off every night at midnight.
import { memo, useCallback, useState } from "react";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "../services/supabase";
import { useStrings } from "../hooks/useStrings";

type T = { zone_id: string; zone: string; since: string | null; allowed: number; can_turn_off: boolean };

export default memo(function RaffleTestBanner() {
  const { lang } = useStrings(); const fr = lang === "fr";
  const [t, setT] = useState<T[]>([]);
  const load = useCallback(() => {
    supabase.rpc("loadq_raffle_test_status").then(({ data }) => setT(Array.isArray(data) ? data : []));
  }, []);
  useFocusEffect(useCallback(() => { load(); const iv = setInterval(load, 60_000); return () => clearInterval(iv); }, [load]));
  if (!t.length) return null;
  const off = (z: T) => Alert.alert(
    fr ? "Désactiver le mode test ?" : "Turn test mode off?",
    fr ? `Le prochain tirage à ${z.zone} sera réel : tous les chauffeurs reçoivent le texto et le tirage remplit la file.`
       : `The next raffle at ${z.zone} will be real: every driver gets the text and the draw fills the line.`,
    [{ text: fr ? "Annuler" : "Cancel", style: "cancel" },
     { text: fr ? "Désactiver" : "Turn off", style: "destructive", onPress: async () => {
        await supabase.rpc("loadq_raffle_set_test_mode", { p_zone: z.zone_id, p_enabled: false }); load(); } }]);
  return (<>{t.map((z) => (
    <View key={z.zone_id} style={{ backgroundColor: "#C62828", borderRadius: 12, padding: 12, marginBottom: 12 }}>
      <Text style={{ color: "#fff", fontWeight: "900", fontSize: 13.5, letterSpacing: 0.4 }}>
        {fr ? "MODE TEST — TIRAGE " : "TEST MODE — RAFFLE "}{z.zone.toUpperCase()}</Text>
      <Text style={{ color: "#fff", fontSize: 12, marginTop: 4, lineHeight: 17 }}>
        {z.since ? `${fr ? "Depuis" : "Since"} ${new Date(z.since).toLocaleString(fr ? "fr-CA" : "en-CA", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. ` : ""}
        {fr ? `Seuls les ${z.allowed} chauffeurs de la liste test peuvent s'inscrire et reçoivent les textos ; le tirage ne remplit pas la file. Se désactive tout seul à minuit.`
            : `Only the ${z.allowed} drivers on the test list can register and get the texts; the draw does not fill the line. Turns itself off at midnight.`}
      </Text>
      {z.can_turn_off && (
        <TouchableOpacity onPress={() => off(z)} style={{ alignSelf: "flex-start", backgroundColor: "#fff", borderRadius: 8, paddingVertical: 7, paddingHorizontal: 12, marginTop: 8 }}>
          <Text style={{ color: "#C62828", fontWeight: "800", fontSize: 12.5 }}>{fr ? "Désactiver le mode test" : "Turn test mode off"}</Text>
        </TouchableOpacity>)}
    </View>))}</>);
});
