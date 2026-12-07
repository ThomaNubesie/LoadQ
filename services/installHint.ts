import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

// Passenger "deferred deep link" (2026-11-29). loadq.ca/get/passager notes the visit before
// sending the phone to its store; on the very first open the app asks once whether this
// network just came from that link, and if so goes straight to passenger sign-up.
// Asked ONCE per install; any failure = normal welcome screen.
const DONE = "loadq.install_hint_done";
const URL = "https://kzjptcpjpwlxfofzhyku.functions.supabase.co/loadq-install-hint";

let pending: Promise<"passenger" | null> | null = null;

export function claimInstallHint(): Promise<"passenger" | null> {
  if (pending) return pending;
  pending = (async () => {
    try {
      if (await AsyncStorage.getItem(DONE)) return null;
      await AsyncStorage.setItem(DONE, "1");
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(URL, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ action: "claim", platform: Platform.OS === "ios" ? "ios" : "android" }),
      });
      clearTimeout(t);
      const j = await r.json().catch(() => null);
      // Invite link (2026-12-05): keep the friend's code; the points card records it once the account exists.
      if (typeof j?.invite === "string" && /^[A-Z0-9]{6}$/.test(j.invite)) await AsyncStorage.setItem("loadq.pending_invite", j.invite);
      return j?.intent === "passenger" ? "passenger" : null;
    } catch { return null; }
  })();
  return pending;
}
