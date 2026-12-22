// Replaced by the Uber-style door-to-door screen (ride.tsx, 2026-12-20). Kept as a redirect so old links
// (notifications, "Edit / pay" on an unpaid trip) still land in the right place with their parameters.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function PickupScheduledRedirect() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: "/(passenger)/ride" as any, params: params as any }} />;
}
