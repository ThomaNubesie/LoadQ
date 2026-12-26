import { useEffect, useRef } from "react";
import { Stack, usePathname, useRouter } from "expo-router";
import { View } from "react-native";
import BrandHeader from "../../components/BrandHeader";
import { Colors } from "../../constants/colors";
import { useDeliveryTracking } from "../../hooks/useDeliveryTracking";
import { useRaffleLock } from "../../hooks/useRaffleLock";

export default function AppLayout() {
  // Runs background location while the driver holds a queue spot or is carrying
  // a parcel; stops when fully idle. Single source of truth for the bg task.
  useDeliveryTracking();

  // Raffle-only mode: while the raffle runs, every driver screen except the raffle (and, for
  // admins, the raffle control) goes to the raffle. When it closes, open the Ottawa lot (360 St Patrick, id ottawa-universal-grocery)
  // board — the line is open from then on.
  const { locked, isAdmin } = useRaffleLock();
  const pathname = usePathname();
  const router = useRouter();
  const wasLocked = useRef(false);
  useEffect(() => {
    if (locked) {
      wasLocked.current = true;
      const allowed = pathname === "/raffle" || (isAdmin && pathname === "/admin-raffle");
      if (!allowed) router.replace("/(app)/raffle" as never);
    } else if (wasLocked.current) {
      wasLocked.current = false;
      router.replace({ pathname: "/(app)/queue", params: { zoneId: "ottawa-universal-grocery", zoneName: "360 St Patrick" } } as never);
    }
  }, [locked, isAdmin, pathname]);
  return (
    <View style={{ flex: 1 }}>
      <BrandHeader />
      <View style={{ flex: 1 }}>
    <Stack screenOptions={{ headerShown:false, contentStyle:{ backgroundColor:Colors.bg } }}>
      <Stack.Screen name="zone-select" />
      <Stack.Screen name="queue" />
      <Stack.Screen name="raffle" />
      <Stack.Screen name="my-loading" />
      <Stack.Screen name="verification" />
      <Stack.Screen name="profile" />
      <Stack.Screen name="alerts" />
      <Stack.Screen name="admin-zones" />
      <Stack.Screen name="loading-history" />
      <Stack.Screen name="edit-vehicle" />
      <Stack.Screen name="admin-destinations" />
      <Stack.Screen name="admin-verify" />
      <Stack.Screen name="admin-user" />
      <Stack.Screen name="admin-inbox" />
      <Stack.Screen name="admin-thread" />
      <Stack.Screen name="messages" />
      <Stack.Screen name="thread" />
      <Stack.Screen name="admin-print-user" />
      <Stack.Screen name="admin-add-user" />
      <Stack.Screen name="loading-times" />
      <Stack.Screen name="admin-docs" />
      <Stack.Screen name="feeder" />
      <Stack.Screen name="scheduled" />
      <Stack.Screen name="scheduled-trip" />
      <Stack.Screen name="admin-payments" />
      <Stack.Screen name="admin-raffle" />
      <Stack.Screen name="admin-team" />
      <Stack.Screen name="admin-reviews" />
      <Stack.Screen name="rules" />
      <Stack.Screen name="licensing" />
      <Stack.Screen name="access" />
    </Stack>
      </View>
      </View>
  );
}
