// A parcel's delivery details for the driver (2026-12-10: "who pays … driver should get these details on his my loading").
// Recipient (tap to call), drop-off (exact address if the client gave one, else the LoadQ lot and its address),
// and who pays: sender, recipient, or split.
import { Text, Linking } from "react-native";
import { Colors } from "../constants/colors";

export type ParcelFields = {
  kind?: string | null; recipient_name?: string | null; recipient_phone?: string | null;
  parcel_dropoff?: string | null; parcel_dropoff_lot_address?: string | null; parcel_address?: string | null;
  parcel_payer?: "sender" | "recipient" | "split" | string | null;
};

export default function ParcelInfo({ s, fr }: { s: ParcelFields; fr: boolean }) {
  if (s.kind !== "parcel") return null;
  const payer = s.parcel_payer === "sender" ? (fr ? "l'expéditeur" : "the sender")
    : s.parcel_payer === "recipient" ? (fr ? "le destinataire (encaisser à la livraison)" : "the recipient (collect on delivery)")
    : s.parcel_payer === "split" ? (fr ? "partagé expéditeur / destinataire" : "split sender / recipient") : null;
  const drop = s.parcel_address
    ? `${s.parcel_address}${s.parcel_dropoff ? ` (${fr ? "lot" : "lot"} ${s.parcel_dropoff})` : ""}`
    : s.parcel_dropoff ? `${s.parcel_dropoff}${s.parcel_dropoff_lot_address ? ` — ${s.parcel_dropoff_lot_address}` : ""}` : null;
  const line = { color: "#8A5A14", fontSize: 11.5, fontWeight: "700" as const, marginTop: 2 };
  return (<>
    {(s.recipient_name || s.recipient_phone) && (
      <Text style={line} numberOfLines={1}>
        {fr ? "Pour " : "For "}{s.recipient_name ?? "—"}
        {s.recipient_phone ? <Text onPress={() => Linking.openURL(`tel:${s.recipient_phone}`)} style={{ textDecorationLine: "underline" }}> · ☎ {s.recipient_phone}</Text> : null}
      </Text>)}
    {drop && <Text style={line}>{fr ? "Dépôt : " : "Drop-off: "}{drop}</Text>}
    {payer && <Text style={line}>{fr ? "Payé par : " : "Paid by: "}{payer}</Text>}
  </>);
}
