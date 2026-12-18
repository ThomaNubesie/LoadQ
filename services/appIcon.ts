// Home-screen icon by profile and language (Thomas, 2026-12-18, option B): drivers see « CHAUFFEUR » / « DRIVER », passengers
// « PASSAGER » / « PASSENGER » under « LQ »; before a profile is known, the default « LQ » icon.
//
// The native part only exists from store build 1.2.27. Older binaries run this same JavaScript (they share the 1.2.26
// update stream), so the module is required lazily and every failure is swallowed: on an old binary this does nothing.
// The icon is changed only when the wanted one differs from the last one set (iOS shows a notice each time; on some
// Android launchers a switch can drop the home-screen shortcut), so it happens once per profile or language change.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getCurrentLang } from "../hooks/useStrings";

const KEY = "loadq.appIcon";
let mod: any = undefined;
function native(): any {
  if (mod === undefined) {
    try { mod = require("expo-alternate-app-icons"); } catch { mod = null; }
  }
  return mod;
}

let lastRole: "driver" | "passenger" | null = null;

// home: the route the app opens on for this account ("/(passenger)/…" = passenger, anything else signed-in = driver)
export async function syncAppIcon(home?: string | null): Promise<void> {
  try {
    if (home !== undefined) lastRole = !home ? null : home.startsWith("/(passenger)") ? "passenger" : "driver";
    const M = native();
    if (!M || !M.supportsAlternateIcons || typeof M.setAlternateAppIcon !== "function") return;
    const fr = getCurrentLang() === "fr";
    const name = lastRole === null ? null
      : lastRole === "passenger" ? (fr ? "Passager" : "Passenger")
      : (fr ? "Chauffeur" : "Driver");
    const last = await AsyncStorage.getItem(KEY);
    if ((last ?? "") === (name ?? "")) return;
    await M.setAlternateAppIcon(name);
    await AsyncStorage.setItem(KEY, name ?? "");
  } catch { /* never break the app over an icon */ }
}
