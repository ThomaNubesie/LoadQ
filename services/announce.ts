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
// no id: the oldest unread one; an id (from Alerts or a tapped notification): that one, read or not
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

// 2027-01-02 (Thomas: "if i click on it … both numbers should be erased"): opening an announcement IS reading it.
// Marks it read, refreshes the Alerts bell + app-icon badge, and clears that announcement's notification from the
// phone's notification centre.
// Same for every alert, not only announcements (Thomas: "alerte notification should be the same").
export async function markRead(alertId: string, key?: string | null) {
  await supabase.from("alerts").update({ read_at: new Date().toISOString() }).eq("id", alertId).is("read_at", null);
  alertsChanged();
  await refreshBadges(key ?? null, false);
}

// app-icon number = unread alerts; clear the phone's notifications for `key` (data.ref / data.alertRef), or all of
// them once nothing is left unread
export async function refreshBadges(key: string | null, all: boolean) {
  const r = await fetchMine().catch(() => null);
  try {
    const none = all || (r != null && r.unread === 0);
    const shown = await Notifications.getPresentedNotificationsAsync();
    for (const n of shown) {
      const d = (n.request.content.data ?? {}) as Record<string, unknown>;
      if (none || (key && (d.ref === key || d.alertRef === key))) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
  } catch { /* ignore */ }
}

// the signed-in person's alert row for an announcement key (a tapped notification carries the key as data.ref)
export async function alertIdForRef(ref: string): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("alerts").select("id").eq("user_id", user.id).eq("kind", "announce").eq("ref", ref)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
