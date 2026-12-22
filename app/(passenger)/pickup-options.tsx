import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Route as RouteIcon, Home, MapPinned, CalendarClock, ChevronRight } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";

export default function PickupOptionsScreen() {
  const router = useRouter();
  const { t, lang } = useStrings();
  const fr = lang === "fr";

  // Four, not three. "Pick me up now" and "Arrange a pickup" were previously one card — but they
  // are different products: one chooses the nearest zone and dispatches immediately, the other
  // lets you choose the zone, takes payment up front and pools you into a run. Naming them by
  // their route ("home → loading zone") hid that, because the route is identical. They are named
  // by NOW vs ARRANGED instead, and each leads with the question that identifies its rider.
  const OPTIONS = [
    {
      key: "on_route", icon: RouteIcon, warm: false,
      title: t("optOnRouteTitle"), desc: t("optOnRouteDesc"), price: t("optOnRouteMeta"),
      go: () => router.push({ pathname: "/(passenger)/request-ride" as any, params: { kind: "route_pickup" } }),
    },
    {
      key: "on_demand", icon: Home, warm: false,
      title: t("optNowTitle"), desc: t("optNowDesc"), price: t("optNowMeta"),
      go: () => router.push({ pathname: "/(passenger)/request-ride" as any, params: { kind: "on_demand" } }),
    },
    {
      key: "home_zone", icon: CalendarClock, warm: true,
      title: t("optArrangeTitle"), desc: t("optArrangeDesc"), price: t("optArrangeMeta"),
      go: () => router.push("/(passenger)/pickup-request" as any),
    },
    {
      key: "door", icon: MapPinned, warm: true,
      title: t("optDoorTitle"), desc: t("optDoorDesc"), price: t("optDoorMeta"),
      go: () => router.push("/(passenger)/ride" as any),   // Uber-style door-to-door (2026-12-20)
    },
  ];

  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{fr ? "Comment être pris en charge" : "How to get picked up"}</Text>
        <View style={{ width: 22 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}>
        {OPTIONS.map(o => (
          <TouchableOpacity key={o.key} style={s.card} onPress={o.go} activeOpacity={0.85}>
            <View style={[s.icon, o.warm && s.iconWarm]}><o.icon size={20} color={o.warm ? Colors.accentWarmText : Colors.accent} strokeWidth={2.2} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>{o.title}</Text>
              <Text style={s.cardDesc}>{o.desc}</Text>
              <Text style={[s.price, o.warm ? { color: Colors.accentWarmText } : { color: Colors.accent }]}>{o.price}</Text>
            </View>
            <ChevronRight size={18} color={Colors.t3} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
  title: { color: Colors.t1, fontSize: 18, fontWeight: "800" },
  card: { flexDirection: "row", alignItems: "flex-start", gap: 12, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 15, padding: 14 },
  icon: { width: 38, height: 38, borderRadius: 11, backgroundColor: "rgba(47,111,224,0.12)", alignItems: "center", justifyContent: "center" },
  iconWarm: { backgroundColor: "rgba(255,138,26,0.15)" },
  cardTitle: { color: Colors.t1, fontSize: 15, fontWeight: "800" },
  cardDesc: { color: Colors.t2, fontSize: 12, lineHeight: 17, marginTop: 3 },
  price: { fontSize: 11.5, fontWeight: "800", marginTop: 6 },
});
