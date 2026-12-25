// Unread alerts count for the Alerts bell (2026-12-25) — refreshed on mount, when the app returns, and when an alert
// or announcement is read.
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { AlertsAPI } from "../services/alerts";
import { onAlertsChanged } from "../services/announce";

export function useUnreadAlerts(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => { AlertsAPI.unreadCount().then((c) => { if (alive) setN(c); }).catch(() => {}); };
    load();
    const sub = AppState.addEventListener("change", (st) => { if (st === "active") load(); });
    const off = onAlertsChanged(load);
    const iv = setInterval(load, 60_000);
    return () => { alive = false; sub.remove(); off(); clearInterval(iv); };
  }, []);
  return n;
}
