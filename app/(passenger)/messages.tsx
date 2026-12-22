import { useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Colors } from "../../constants/colors";
import { MessagesAPI } from "../../services/messages";
import { useStrings } from "../../hooks/useStrings";
import MessageThreadView from "../../components/MessageThreadView";
import UserActionMenu from "../../components/UserActionMenu";
import { ArrowLeft } from "lucide-react-native";

export default function PassengerMessagesScreen() {
  const router = useRouter();
  const { t }  = useStrings();
  const [adminId, setAdminId] = useState<string | null>(null);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    (async () => {
      const id = await MessagesAPI.getAdminId();
      setAdminId(id);
      setResolved(true);
    })();
  }, []);

  return (
    <SafeAreaView style={s.container} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.replace("/(passenger)/profile")}>
          <ArrowLeft size={20} color={Colors.t2} strokeWidth={2} />
        </TouchableOpacity>
        <Text style={s.title}>{t.messagesLabel}</Text>
        <View style={{ width: 24, alignItems: "flex-end" }}>
          {adminId && <UserActionMenu userId={adminId} userName={t.loadqSupport} />}
        </View>
      </View>

      {!resolved
        ? <Text style={s.empty}>{t.loading}</Text>
        : !adminId
          ? <Text style={s.empty}>{t.supportUnavailable}</Text>
          : <MessageThreadView otherId={adminId} otherName={t.loadqSupport} channel="support" />}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  header:    { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 0.5, borderBottomColor: Colors.border },
  back:      { fontSize: 20, color: Colors.t2, width: 24 },
  title:     { fontSize: 17, fontWeight: "700", color: Colors.t1 },
  empty:     { color: Colors.t3, textAlign: "center", marginTop: 40 },
});
