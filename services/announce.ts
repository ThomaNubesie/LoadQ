// 2026-12-25 (Thomas): announcements stay pending until read — on the app icon, on the Alerts bell, and as a window
// when the app opens (« Plus tard » / « Marquer comme lu »). Small event bus so a notification tap, the Alerts list or
// the app coming back to the foreground can all ask the window (components/AnnouncementGate) to open, and the bells
// to refresh their count.
import * as Notifications from "expo-notifications";
import { supabase } from "./supabase";

type L = () => void;
type O = (alertId?: string) => void;
const openers: O[] = [], counters: L[] = [];
export const onOpenAnnouncement = (f: O) => { openers.push(f); return () => { const i = openers.indexOf(f); if (i >= 0) openers.splice(i, 1); }; };
// no id: the oldest unread one; an id (from Alerts): that one, read or not (2026-12-25)
export const openAnnouncement = (alertId?: string) => openers.forEach((f) => { try { f(alertId); } catch { /* ignore */ } });
export const onAlertsChanged = (f: L) => { counters.push(f); return () => { const i = counters.indexOf(f); if (i >= 0) counters.splice(i, 1); }; };
export const alertsChanged = () => counters.forEach((f) => { try { f(); } catch { /* ignore */ } });

export type Announcement = { alert_id: string; key: string; image: string | null; title_fr: string | null; title_en: string | null;
  body_fr: string | null; body_en: string | null; link: string | null; link_fr: string | null; link_en: string | null; read_at?: string | null };

export async function fetchOne(alertId: string): Promise<Announcement | null> {
  const { data } = await supabase.rpc("loadq_announcement_get", { p_alert: alertId });
  return (data ?? null) as Announcement | null;
}

// oldest unread announcement + total unread alerts; also sets the app-icon badge to that count
export async function fetchMine(): Promise<{ unread: number; item: Announcement | null }> {
  const { data } = await supabase.rpc("loadq_my_announcement");
  const unread = Number(data?.unread ?? 0);
  try { await Notifications.setBadgeCountAsync(unread); } catch { /* ignore */ }
  return { unread, item: (data?.item ?? null) as Announcement | null };
}

export async function markRead(alertId: string) {
  await supabase.from("alerts").update({ read_at: new Date().toISOString() }).eq("id", alertId);
  alertsChanged();
  fetchMine().catch(() => {});
}
