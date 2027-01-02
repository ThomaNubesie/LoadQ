import { useEffect, useRef, useState } from "react";
import { Stack, router } from "expo-router";
import * as Updates from "expo-updates";
import { whenRouted } from "../services/bootNav";
import AnnouncementGate from "../components/AnnouncementGate";
import { openAnnouncement, fetchMine, alertIdForRef } from "../services/announce";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { View, Text, AppState, Platform } from "react-native";
import { SessionAPI } from "../services/session";
import { StripeProvider } from "@stripe/stripe-react-native";
import { initLang } from "../hooks/useStrings";
import { loadTheme } from "../services/theme";
import { BillingAPI } from "../services/billing";
import { PushAPI } from "../services/push";
import { LocationAPI } from "../services/location";
// Import registers the background-location TaskManager task at startup (incl.
// OS background relaunch). stopBackgroundTracking() is called on sign-out.
import { stopBackgroundTracking } from "../services/backgroundLocation";
import { MessageEvents } from "../services/messageEvents";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import WhatsNew from "../components/WhatsNew";
import Wordmark from "../components/Wordmark";
import Blocked from "../components/Blocked";
import { BlockAPI, NOT_BLOCKED, type Block } from "../services/block";

const safe = (fn: () => void) => { try { fn(); } catch { /* never trap the splash */ } };

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [block, setBlock] = useState<Block>(NOT_BLOCKED);

  // 1) SPLASH CONTROL ONLY. Nothing native/heavy runs here, so the UI always
  // reveals — as soon as language loads, and forced after 4s no matter what.
  useEffect(() => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; setReady(true); } };
    const splashTimer = setTimeout(finish, 4000);
    Promise.all([initLang(), loadTheme()]).then(finish).catch(finish);
    return () => clearTimeout(splashTimer);
  }, []);

  // 2) NATIVE SERVICES — started only AFTER the first frame paints (gated on
  // `ready` + a short delay), individually guarded. This keeps crashy native
  // inits (RevenueCat / FCM / location on old Google Play Services) entirely off
  // the launch path, so they can never trap or kill the splash on old devices.
  // (A true native-load crash isn't JS-catchable, so deferring is the real
  // mitigation here, not the try/catch.)
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const startFor = (userId?: string) => {
      safe(() => BillingAPI.configure());
      if (userId) safe(() => BillingAPI.identify(userId));
      safe(() => PushAPI.register());
      safe(() => LocationAPI.start());
      safe(() => MessageEvents.start());
    };

    const t = setTimeout(() => {
      if (cancelled) return;
      supabase.auth.getUser()
        .then(({ data }) => { if (!cancelled && data.user) startFor(data.user.id); })
        .catch(() => {});
    }, 600);

    let sub: { subscription: { unsubscribe: () => void } } | null = null;
    safe(() => {
      sub = supabase.auth.onAuthStateChange((_e, session) => {
        if (cancelled) return;
        if (session?.user) startFor(session.user.id);
        else safe(() => { LocationAPI.stop(); MessageEvents.stop(); stopBackgroundTracking(); });
      }).data;
    });

    return () => {
      cancelled = true; clearTimeout(t);
      sub?.subscription.unsubscribe();
      safe(() => { LocationAPI.stop(); MessageEvents.stop(); });
    };
  }, [ready]);

  // 2b) SINGLE-ACTIVE-SESSION enforcement. The ON/OFF switch lives in the DB
  // (app_flags.single_session_enforce) so it toggles with NO rebuild. While the
  // flag is off this is fully inert — nobody is kicked. When the flag flips on
  // (initial fetch, realtime, or foreground refresh): watch active_sessions and
  // re-check on foreground; if another device has claimed the seat, sign this
  // device out and bounce to sign-in.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let userId: string | null = null;
    let unsubSession: (() => void) | null = null;

    const stopWatch = () => { unsubSession?.(); unsubSession = null; };

    const kick = async () => {
      if (cancelled) return;
      stopWatch();
      await SessionAPI.clearLocal();
      safe(() => { LocationAPI.stop(); MessageEvents.stop(); stopBackgroundTracking(); });
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      try { router.replace("/(auth)/sign-in" as never); } catch { /* noop */ }
    };

    // Reconcile desired state: watch only when (signed-in AND flag on).
    const sync = () => {
      if (cancelled) return;
      if (userId && SessionAPI.isEnforcing()) {
        if (!unsubSession) unsubSession = SessionAPI.subscribe(userId, kick);
        SessionAPI.isCurrent(userId).then((ok) => { if (!ok) kick(); });
      } else {
        stopWatch();
      }
    };

    // Who's signed in.
    supabase.auth.getUser().then(({ data }) => { if (!cancelled) { userId = data.user?.id ?? null; sync(); } }).catch(() => {});
    const { data: authSub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (cancelled) return; userId = session?.user?.id ?? null; sync();
    });

    // The remote flag: initial fetch, realtime flips, and foreground refresh.
    SessionAPI.refreshEnforcement().then(() => sync());
    const unsubFlag = SessionAPI.subscribeFlag(() => sync());
    const appStateSub = AppState.addEventListener("change", (st) => {
      if (st === "active") SessionAPI.refreshEnforcement().then(() => sync());
    });

    return () => {
      cancelled = true; stopWatch();
      authSub.subscription.unsubscribe(); unsubFlag(); appStateSub.remove();
    };
  }, [ready]);

  // 2c) BLOCKED ACCOUNTS. Checked on sign-in, on every foreground, and by realtime on the
  // driver's own row so a block applied mid-shift lands while the app is open rather than at
  // the next cold start.
  //
  // Fail-safe is OPEN — a failed check leaves the driver unblocked. The database refuses a
  // blocked driver a place in any line whatever the app believes, so the cost of this being
  // wrong is a wasted tap; the cost of the opposite is locking someone out of their evening's
  // work because a request timed out in a parking lot.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let unsub: (() => void) | null = null;

    const refresh = () => {
      BlockAPI.check().then((b) => { if (!cancelled) setBlock(b); });
    };

    const watch = (userId: string | null) => {
      unsub?.(); unsub = null;
      if (!userId) { setBlock(NOT_BLOCKED); return; }
      refresh();
      unsub = BlockAPI.subscribe(userId, refresh);
    };

    supabase.auth.getUser()
      .then(({ data }) => { if (!cancelled) watch(data.user?.id ?? null); })
      .catch(() => {});
    const { data: authSub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (!cancelled) watch(session?.user?.id ?? null);
    });
    const appStateSub = AppState.addEventListener("change", (st) => {
      if (st === "active") refresh();
    });

    return () => {
      cancelled = true; unsub?.();
      authSub.subscription.unsubscribe(); appStateSub.remove();
    };
  }, [ready]);

  // 3) Push-tap routing — also gated on `ready` + guarded, since touching
  // expo-notifications at cold mount can crash on old FCM / Play Services.
  useEffect(() => {
    if (!ready) return;
    let sub: { remove: () => void } | null = null;
    // 2026-12-25 diagnostics: which OTA update is running, and what each tap carried (loadq_client_diag).
    const upd = () => ({ update_id: Updates.updateId ?? null, runtime: Updates.runtimeVersion ?? null, channel: Updates.channel ?? null,
                         created_at: Updates.createdAt ? Updates.createdAt.toISOString() : null, embedded: Updates.isEmbeddedLaunch, platform: Platform.OS });
    const diag = (kind: string, payload: Record<string, unknown>) => {
      supabase.auth.getUser().then(({ data: u }) => {
        if (u.user?.id) supabase.from("loadq_client_diag").insert({ user_id: u.user.id, kind, payload: { ...payload, ...upd() } }).then(() => {}, () => {});
      }).catch(() => {});
    };
    safe(() => { supabase.rpc("loadq_diag_boot", { p_payload: upd() }).then(() => {}, () => {}); });
    // 2026-12-25: the app-icon badge = unread alerts (announcements stay counted until « Marquer comme lu »).
    const syncBadge = () => safe(() => { fetchMine().catch(() => {}); });
    syncBadge();
    const badgeSub = AppState.addEventListener("change", (st) => { if (st === "active") syncBadge(); });
    const handled = new Set<string>();
    const go = (resp: Notifications.NotificationResponse | null) => {
      if (!resp) return;
      // the same tap can arrive twice (listener + last response at launch): handle it once
      const rid = resp.notification.request.identifier;
      if (rid && handled.has(rid)) return;
      if (rid) handled.add(rid);
      // iOS can return the same "last response" on every launch: remember the last 20 handled on the phone
      AsyncStorage.getItem("loadq.pushHandled").then((raw) => {
        const seen: string[] = raw ? JSON.parse(raw) : [];
        if (rid && seen.includes(rid)) return;
        if (rid) AsyncStorage.setItem("loadq.pushHandled", JSON.stringify([...seen, rid].slice(-20))).catch(() => {});
        // wait for the start-up redirect, then open the notification's screen on top of home (2026-12-25)
        whenRouted(() => route(resp));
      }).catch(() => whenRouted(() => route(resp)));
    };
    const route = (resp: Notifications.NotificationResponse) => {
      const data = resp.notification.request.content.data as { route?: string; alertRef?: string; type?: string; offer_id?: string } | undefined;
      diag("push_tap", { data: (data ?? null) as unknown, action: resp.actionIdentifier });
      try {
        // A7 dispatch: a ride offer opens the accept/decline screen directly.
        if (data?.type === "ride_offer") {
          router.push({ pathname: "/(app)/ride-offer", params: data.offer_id ? { offer_id: String(data.offer_id) } : {} } as never);
          return;
        }
        // A1: a driver submitting a document notifies admins → open the review queue.
        if (data?.type === "doc_submitted") { router.push("/(app)/admin-docs" as never); return; }
        // A1: approve/reject/expiry notifies the driver → open their Verification screen.
        if (data?.type === "doc_review" || data?.type === "doc_expired") { router.push("/(app)/verification" as never); return; }
        // 2026-12-17: a personal message opens that conversation (messages now have a support / personal channel)
        const m = data as { kind?: string; channel?: string; sender_id?: string } | undefined;
        if (m?.kind === "message" && m.channel === "personal" && m.sender_id) {
          router.push({ pathname: "/(app)/thread", params: { id: String(m.sender_id) } } as never); return;
        }
        // 2026-12-20 (Thomas: "each notification should have a route, excluding regular alerts"):
        // every kind of notification opens its own screen; only plain alerts fall through to Alerts.
        const d = (data ?? {}) as Record<string, any>;
        // 2026-12-25: a broadcast (new lot, announcement) opens the announcement screen in both apps.
        // the announcement opens as a window over the current screen (components/AnnouncementGate)
        // 2027-01-02 (Thomas: "when i click on it it should go straight to the notification"): open Alerts in the right
        // app with that announcement highlighted, and show it on top — opening it marks it read (both counts drop).
        if (d.kind === "announce" || d.kind === "new_lot" || d.type === "announce") {
          const ref = String(d.ref ?? (d.kind === "new_lot" ? "new_lot_360_st_patrick" : ""));
          supabase.auth.getUser().then(async ({ data: u }) => {
            const uid = u.user?.id;
            const { data: drv } = uid ? await supabase.from("drivers").select("id").eq("id", uid).maybeSingle() : { data: null };
            const id = ref ? await alertIdForRef(ref) : null;
            const pathname = drv ? "/(app)/alerts" : "/(passenger)/alerts";
            router.push((id ? { pathname, params: { focus: id } } : pathname) as never);
            if (id) setTimeout(() => openAnnouncement(id), 450); else openAnnouncement();
          }).catch(() => openAnnouncement());
          return;
        }
        if (!d.route) {
          const typ = String(d.type ?? d.kind ?? d.screen ?? "");
          if (typ === "access") { router.push("/(app)/access" as never); return; }   // payment reminders + receipts (2026-12-26)
          if (typ === "new_review") { router.push({ pathname: "/(app)/profile", params: { focus: "reviews" } } as never); return; }
          if (typ === "doc_rejected" || typ === "doc_expiring") { router.push("/(app)/verification" as never); return; }
          if (typ === "raffle") { router.push("/(app)/raffle" as never); return; }
          if (typ === "too_far" || typ === "join_offer") { router.push("/(app)/queue" as never); return; }
          if (typ === "message") {
            // support / admin message: the driver's or the passenger's inbox
            supabase.auth.getUser().then(async ({ data: u }) => {
              const uid = u.user?.id;
              const { data: drv } = uid ? await supabase.from("drivers").select("id").eq("id", uid).maybeSingle() : { data: null };
              router.push((drv ? "/(app)/messages" : "/(passenger)/messages") as never);
            }).catch(() => {});
            return;
          }
        }
        // 2027-01-02: plain alerts open the right app's Alerts with that alert highlighted (it is read there, both counts drop)
        if (d.route) { router.push((d.alertRef ? { pathname: d.route, params: { focus: String(d.alertRef) } } : d.route) as never); return; }
        supabase.auth.getUser().then(async ({ data: u }) => {
          const uid = u.user?.id;
          const { data: drv } = uid ? await supabase.from("drivers").select("id").eq("id", uid).maybeSingle() : { data: null };
          const pathname = drv ? "/(app)/alerts" : "/(passenger)/alerts";
          router.push((d.alertRef ? { pathname, params: { focus: String(d.alertRef) } } : pathname) as never);
        }).catch(() => router.push("/(app)/alerts" as never));
      } catch (e) { diag("push_route_error", { error: String((e as Error)?.message ?? e), data: (data ?? null) as unknown }); }
    };
    safe(() => {
      sub = Notifications.addNotificationResponseReceivedListener(go);
      Notifications.getLastNotificationResponseAsync().then(go).catch(() => {});
    });
    return () => { sub?.remove(); badgeSub.remove(); };
  }, [ready]);

  if (!ready) return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={{ flex:1, backgroundColor:Colors.bg, alignItems:"center", justifyContent:"center" }}>
        <Wordmark style={{ fontSize: 32 }} />
      </SafeAreaView>
    </SafeAreaProvider>
  );

  // The navigator is not merely covered — it is not mounted. Nothing to swipe back to, no
  // tab bar, no deep link or notification tap that lands anywhere else.
  if (block.blocked) return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Blocked block={block} />
    </SafeAreaProvider>
  );

  return (
    <StripeProvider publishableKey={process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ""} merchantIdentifier="merchant.ca.loadq">
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown:false, contentStyle:{ backgroundColor:Colors.bg } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(app)" />
          <Stack.Screen name="(admin)" />
          <Stack.Screen name="ref/[id]" />
          <Stack.Screen name="announcement" />
        </Stack>
        <WhatsNew />
        <AnnouncementGate />
      </SafeAreaProvider>
    </StripeProvider>
  );
}
