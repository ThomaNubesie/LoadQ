// Announcement screen (2026-12-25, Thomas: "when i click on the notification on both passenger and driver app it
// opens nothing"). A broadcast notification (data.kind = "announce" or "new_lot") opens this screen in either app:
// the card image, the bilingual text and an optional button (directions). Content comes from the notification's
// data; "new_lot" without data falls back to the 360 St Patrick announcement sent on 2026-12-25.
import { View, Text, Image, ScrollView, TouchableOpacity, StyleSheet, Linking, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, router } from "expo-router";
import { ArrowLeft, Navigation } from "lucide-react-native";
import { Colors } from "../constants/colors";
import { useStrings } from "../hooks/useStrings";

const ORANGE = "#FF8A1A";
const NEW_LOT = {
  image: "https://kzjptcpjpwlxfofzhyku.supabase.co/storage/v1/object/public/marketing/loadq/new-lot-360-st-patrick-2026-12-25.png",
  title_fr: "Nouveau point de départ à Ottawa", title_en: "New Ottawa pickup point",
  body_fr: "Dès aujourd'hui, 25 décembre, tous les départs LoadQ d'Ottawa se font au 360, rue St Patrick, Ottawa.\n\nSur place : toilettes, restaurant et salle d'attente.\n\nLe stationnement Universal Grocery (140, rue George) n'est plus un point de départ LoadQ : merci de ne plus vous y présenter.",
  body_en: "From today, December 25, all LoadQ departures from Ottawa leave from 360 St Patrick St, Ottawa.\n\nOn site: restrooms, a restaurant and a waiting area.\n\nThe Universal Grocery lot (140 George St) is no longer a LoadQ pickup point — please don't go there.",
  link: "https://maps.google.com/?q=360+St+Patrick+St,+Ottawa,+ON",
  link_fr: "Itinéraire", link_en: "Directions",
};

export default function Announcement() {
  const p = useLocalSearchParams<Record<string, string>>();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const { width } = useWindowDimensions();
  const base = p.kind === "new_lot" || !p.title_fr ? NEW_LOT : null;
  const a = {
    image: p.image || base?.image || "",
    title: (fr ? p.title_fr : p.title_en) || (fr ? base?.title_fr : base?.title_en) || "",
    body: (fr ? p.body_fr : p.body_en) || (fr ? base?.body_fr : base?.body_en) || "",
    link: p.link || base?.link || "",
    linkLabel: (fr ? p.link_fr : p.link_en) || (fr ? base?.link_fr : base?.link_en) || (fr ? "Ouvrir" : "Open"),
  };
  const imgW = Math.min(width - 32, 520);
  const close = () => { try { router.canGoBack() ? router.back() : router.replace("/" as never); } catch { router.replace("/" as never); } };

  return (
    <SafeAreaView style={s.screen} edges={["top", "left", "right"]}>
      <View style={s.head}>
        <TouchableOpacity onPress={close} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.wm}>LOAD<Text style={{ color: ORANGE }}>Q</Text></Text>
        <View style={{ width: 22 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, alignItems: "center" }}>
        {!!a.image && <Image source={{ uri: a.image }} style={{ width: imgW, height: imgW * 1.25, borderRadius: 18 }} resizeMode="cover" />}
        <View style={{ width: imgW, marginTop: 16 }}>
          {!!a.title && <Text style={s.title}>{a.title}</Text>}
          {!!a.body && <Text style={s.body}>{a.body}</Text>}
          {!!a.link && (
            <TouchableOpacity style={s.btn} onPress={() => Linking.openURL(a.link)} activeOpacity={0.85}>
              <Navigation size={17} color="#fff" /><Text style={s.btnT}>{a.linkLabel}</Text>
            </TouchableOpacity>)}
          <TouchableOpacity style={s.ghost} onPress={close} activeOpacity={0.85}>
            <Text style={s.ghostT}>{fr ? "Fermer" : "Close"}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 },
  wm: { color: Colors.t1, fontWeight: "900", fontSize: 20, letterSpacing: 0.5 },
  title: { color: Colors.t1, fontWeight: "900", fontSize: 22, marginBottom: 8 },
  body: { color: Colors.t2 ?? Colors.t1, fontSize: 15.5, lineHeight: 22 },
  btn: { marginTop: 18, backgroundColor: ORANGE, borderRadius: 14, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  btnT: { color: "#fff", fontWeight: "900", fontSize: 16 },
  ghost: { marginTop: 10, borderRadius: 14, paddingVertical: 13, alignItems: "center", borderWidth: 1, borderColor: Colors.border },
  ghostT: { color: Colors.t1, fontWeight: "800", fontSize: 15 },
});
