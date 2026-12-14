// "Mes points" (2026-12-05): balance, invite, history with date and time (credited / used), rules.
import { ScrollView, View, Text, TouchableOpacity, ActivityIndicator, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ChevronLeft } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { usePoints, PointsDetails } from "../../components/PointsCard";

export default function PointsScreen() {
  const router = useRouter();
  const { t } = useStrings();
  const { p, reload } = usePoints();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.bg }} edges={["top", "left", "right", "bottom"]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 10 }}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}><ChevronLeft size={24} color={Colors.t1} /></TouchableOpacity>
        <Text style={{ color: Colors.t1, fontSize: 18, fontWeight: "900" }}>{t("ptsTitle")}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await reload(); setRefreshing(false); }} />}>
        {p ? <PointsDetails p={p} /> : <ActivityIndicator color={Colors.t2} style={{ marginTop: 40 }} />}
      </ScrollView>
    </SafeAreaView>
  );
}
