// Start-up gate when a driver has no access (2026-12-26): the monthly access screen (mockup C) replaces the old
// C$34.99 Stripe subscription paywall. As soon as access is valid again, the driver goes on to pick a lot.
import { useCallback } from "react";
import { useRouter } from "expo-router";
import AccessScreen from "../../components/AccessScreen";
export default function SubscribeScreen() {
  const router = useRouter();
  const onAccess = useCallback(() => router.replace("/(app)/zone-select"), [router]);
  return <AccessScreen onBack={() => router.replace("/(auth)/welcome")} onAccess={onAccess} />;
}
