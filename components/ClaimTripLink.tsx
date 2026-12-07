// "Un trajet manque ?" — claim a seat bought at the lot by its reference (LQ-XXXX), for a
// passenger whose trip didn't attach by phone (they registered another number). 2026-11-29.
import { useState } from "react";
import { View, Text, TouchableOpacity, Modal, TextInput, KeyboardAvoidingView, Platform, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import { useStrings } from "../hooks/useStrings";

export default function ClaimTripLink({ onClaimed }: { onClaimed: () => void }) {
  const { lang } = useStrings();
  const fr = lang === "fr";
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; ok?: boolean } | null>(null);

  const ERR: Record<string, [string, string]> = {
    bad_format: ["Le code ressemble à LQ-AB12.", "The code looks like LQ-AB12."],
    not_found: ["Code introuvable. Vérifiez le texto reçu.", "Code not found. Check the text you received."],
    already_claimed: ["Ce trajet est déjà dans un autre compte.", "This trip is already in another account."],
    too_many_attempts: ["Trop d'essais. Réessayez dans une heure.", "Too many tries. Try again in an hour."],
    not_a_passenger: ["Disponible pour les comptes passagers.", "Available for passenger accounts."],
  };

  const submit = async () => {
    const c = code.trim().toUpperCase();
    if (!c) return;
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("loadq_claim_seat_trip", { p_reference: c.startsWith("LQ-") ? c : `LQ-${c.replace(/^LQ/, "")}` });
    setBusy(false);
    if (error || !data?.ok) {
      const e = ERR[data?.error] ?? ["Impossible pour le moment.", "Not possible right now."];
      return setMsg({ t: fr ? e[0] : e[1] });
    }
    setMsg({ ok: true, t: data.already
      ? (fr ? "Ce trajet est déjà dans votre compte." : "This trip is already in your account.")
      : (fr ? `Ajouté — ${data.seats} place(s). Vous pouvez maintenant évaluer votre chauffeur.` : `Added — ${data.seats} seat(s). You can now rate your driver.`) });
    setCode("");
    onClaimed();
  };

  return (
    <>
      <TouchableOpacity onPress={() => { setOpen(true); setMsg(null); }} style={{ alignItems: "center", paddingVertical: 16 }} activeOpacity={0.7}>
        <Text style={{ color: Colors.t3, fontSize: 13 }}>
          {fr ? "Un trajet manque ? " : "Missing a trip? "}
          <Text style={{ color: Colors.accentP, fontWeight: "700" }}>{fr ? "Entrez votre code (LQ-…)" : "Enter your code (LQ-…)"}</Text>
        </Text>
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={insets.top}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,.5)", justifyContent: "center", padding: 20 }}>
          <View style={{ backgroundColor: Colors.card, borderRadius: 16, padding: 18 }}>
            <Text style={{ color: Colors.t1, fontSize: 17, fontWeight: "800" }}>{fr ? "Ajouter un trajet" : "Add a trip"}</Text>
            <Text style={{ color: Colors.t2, fontSize: 13.5, marginTop: 6, lineHeight: 19 }}>
              {fr ? "Entrez la référence reçue par texto lors de votre achat au point de départ (ex. LQ-AB12)."
                  : "Enter the reference you received by text when you bought your seat at the lot (e.g. LQ-AB12)."}
            </Text>
            <TextInput value={code} onChangeText={setCode} placeholder="LQ-AB12" autoCapitalize="characters" autoCorrect={false}
              placeholderTextColor={Colors.t3} onSubmitEditing={submit}
              style={{ marginTop: 14, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 12, fontSize: 18, fontWeight: "800",
                letterSpacing: 2, color: Colors.t1, textAlign: "center" }} />
            {msg && <Text style={{ marginTop: 10, fontSize: 13.5, color: msg.ok ? Colors.green : Colors.red }}>{msg.t}</Text>}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
              <TouchableOpacity onPress={() => setOpen(false)} style={{ flex: 1, padding: 13, borderRadius: 11, borderWidth: 1, borderColor: Colors.border, alignItems: "center" }}>
                <Text style={{ color: Colors.t2, fontWeight: "700" }}>{msg?.ok ? (fr ? "Fermer" : "Close") : (fr ? "Annuler" : "Cancel")}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={submit} disabled={busy} style={{ flex: 1.4, padding: 13, borderRadius: 11, backgroundColor: Colors.accentP, alignItems: "center" }}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{fr ? "Ajouter" : "Add"}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
