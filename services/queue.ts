import { getCurrentLocationWithTimeout } from "../utils/gpsTimeout";
import * as Location from "expo-location";
import { supabase } from "./supabase";
import { QueueEntry, SeatStatus } from "../constants/types";
import { isWithinHours } from "../utils/loadingTimer";
import { getZoneTimezone } from "../hooks/useZones";
import { DriversAPI } from "./drivers";

// Postgres unique_violation. A queue_entries_zone_dest_position_uniq collision
// means another driver grabbed the same position in the same instant — the
// caller should recompute its slot and retry.
function isUniqueViolation(err: any): boolean {
  return err?.code === "23505" || /duplicate key|unique constraint/i.test(err?.message ?? "");
}

export type AdminQueueRow = {
  id: string; zone_id: string; driver_id: string; position: number; status: string;
  seats_boarded: number | null; seats_locked: number | null; destination_region: string | null;
  driver: { full_name: string | null; phone: string | null } | null;
  vehicle: { make: string | null; model: string | null; seats: number | null } | null;
};
export type AdminPaxReservation = {
  claimStatus: string;
  entry: { id: string; zone_id: string; destination_region: string | null; position: number; driver: { full_name: string | null; phone: string | null } | null } | null;
};

export const QueueAPI = {
  // Profile validation gate. A driver may only join the queue once an admin
  // has verified them AND their profile/vehicle/billing are in good standing.
  async canJoin(): Promise<{ ok: boolean; reason?: string }> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, reason: "Not authenticated" };

    const driver = await DriversAPI.getMe();
    if (!driver) return { ok: false, reason: "Driver profile not found" };

    if (driver.blocked) {
      return { ok: false, reason: "Your account has been blocked. Contact support for help." };
    }
    if (!driver.verified) {
      // The server exempts admins and list writers from the verified rule
      // (queue_entries_require_eligible returns before it checks `verified`),
      // but this gate did not — so an unverified admin was refused by his own
      // phone for something the database would have allowed. Thomas and
      // Rodrigue hit this on 13 Dec. loadq_list_writer_me answers both
      // exemptions in one call; if it fails we fall back to the profile flag.
      let privileged = !!driver.is_admin;
      try {
        const { data: w } = await supabase.rpc("loadq_list_writer_me");
        privileged = privileged || !!(w as any)?.is_admin || !!(w as any)?.can_write;
      } catch { /* keep the profile flag */ }
      if (!privileged) {
        return { ok: false, reason: "Your account is pending verification. An admin will review it shortly." };
      }
    }
    // Name and phone only. dob and sex are collected at signup but are checked
    // nowhere on the server, and requiring them here locked out 16 verified
    // drivers whose records predate those fields — five of whom had worked in
    // the last month and were getting on the line through the tablet instead
    // (Vital Twizeyumukiza, 2026-12-22). They are not needed to join a queue.
    if (!driver.full_name?.trim() || !driver.phone?.trim()) {
      return { ok: false, reason: "Complete your profile (name and phone) before joining." };
    }

    const { data: activeVehicle } = await supabase
      .from("vehicles").select("id")
      .eq("driver_id", user.id).eq("is_active", true).limit(1).maybeSingle();
    if (!activeVehicle) {
      return { ok: false, reason: "Add and select an active vehicle before joining." };
    }

    const entitled = await DriversAPI.hasActiveSubscription();
    if (!entitled) {
      return { ok: false, reason: "Accès suspendu : payez votre mois dans Profil → Mon accès. / Access suspended: pay your month in Profile → My access." };
    }
    return { ok: true };
  },

  // The signed-in user's current ACTIVE queue entry, across ALL zones. We
  // exclude status='ended' because those are yesterday's greyed-out rows kept
  // for the daily history view (P96) — they must NOT count as "I'm already in
  // queue", otherwise the driver is permanently blocked from rejoining the
  // next day until the 3 AM purge fires.
  async getMyEntry(): Promise<QueueEntry | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data } = await supabase
      .from("queue_entries")
      .select("*, driver:drivers(*), vehicle:vehicles(*)")
      .eq("driver_id", user.id)
      .neq("status", "ended")
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data;
  },

  async getZoneQueue(zoneId: string): Promise<QueueEntry[]> {
    const { data } = await supabase
      .from("queue_entries")
      .select("*, driver:drivers(*), vehicle:vehicles(*)")
      .eq("zone_id", zoneId)
      .order("position", { ascending: true });
    return data || [];
  },

  async joinQueue(zoneId: string, vehicleId: string, destinationRegion: string, coords?: { lat: number; lon: number } | null) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { error: "Not authenticated" };
    if (!destinationRegion) return { error: "Destination is required" };
    // Remote-controlled hours via public.queue_window (no app build to change them):
    // joining is open from register_open_hour (midnight) until close_hour (11 PM).
    const qw = await this.getQueueWindow();
    if (!isWithinHours(new Date(), getZoneTimezone(zoneId), qw.register_open_hour, qw.close_hour)) {
      return { error: `Queue closed — joining is open from midnight until ${qw.close_hour}:00 local.` };
    }

    const gate = await this.canJoin();
    if (!gate.ok) return { error: gate.reason };

    // 2026-12-11: the server only lets a driver onto a line when it knows he is AT the lot (position under
    // 10 min old). A phone with background location off had no fresh position (Yannick Kid), so send one right
    // before joining — without making the driver wait ("8 seconds is too much"): the position the Queue screen
    // already holds, else the phone's last known (≤ 2 min, instant), else at most 2 s of fresh GPS.
    try {
      let p = coords ?? null;
      if (!p) {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status === "granted") {
          const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
          const loc = last ?? await getCurrentLocationWithTimeout(2000);
          if (loc) p = { lat: loc.coords.latitude, lon: loc.coords.longitude };
        }
      }
      if (p) await supabase.rpc("update_my_location", { p_lat: p.lat, p_lng: p.lon });
    } catch { /* best effort */ }

    // 60-minute depart cooldown per zone: after a driver Departs from a
    // zone, they can't rejoin THAT zone for 60 minutes. Prevents
    // queue-jumping where a driver picks up one passenger, drops them at
    // an arbitrary nearby spot, and immediately rejoins the front of the
    // line. Loading-history.end_reason='departed' is the source of truth.
    const sixtyMinAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: recentDepart } = await supabase
      .from("loading_history")
      .select("ended_at")
      .eq("driver_id", user.id)
      .eq("zone_id", zoneId)
      .eq("end_reason", "departed")
      .gte("ended_at", sixtyMinAgo)
      .order("ended_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (recentDepart?.ended_at) {
      const elapsed   = Date.now() - new Date(recentDepart.ended_at).getTime();
      const remaining = Math.ceil((60 * 60 * 1000 - elapsed) / 60_000);
      return { error: `You departed this zone recently. Wait ${remaining} min before rejoining.` };
    }

    // Position is scoped to this specific route (zone + destination) and
    // tracks the day's chronological progression — we INCLUDE status='ended'
    // rows when computing max+1 so the numbers reflect the order of arrival
    // across the whole day. Example: if A=1, B=2, C=3 (current loader) and
    // A+B have departed, a new joiner is #4, not #2. The departed rows stay
    // visible in the list (greyed) with their original numbers so the daily
    // history is intact. Reset happens via the 3 AM purge.
    //
    // A DB unique index (queue_entries_zone_dest_position_uniq) guarantees no
    // two drivers ever share a position. Because max+1 is computed client-side
    // it can race, so we retry on a unique violation: each attempt re-reads the
    // now-committed rows, so the loser of the race lands on the next free slot
    // (and re-evaluates whether it's still the first loader on this route).
    const now = new Date();
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: entries } = await supabase
        .from("queue_entries").select("position")
        .eq("zone_id", zoneId)
        .eq("destination_region", destinationRegion)
        .order("position", { ascending: false }).limit(1);
      const position = entries?.[0]?.position ? entries[0].position + 1 : 1;

      // Auto-promote: if there's no driver currently loading on this route,
      // this new entry goes straight into 'loading' with a fresh timer.
      // Otherwise they wait in line.
      const { data: existingLoading } = await supabase
        .from("queue_entries").select("id")
        .eq("zone_id", zoneId)
        .eq("destination_region", destinationRegion)
        .eq("status", "loading")
        .limit(1);
      const isFirstLoader = !existingLoading || existingLoading.length === 0;

      const insertPayload: Record<string, unknown> = {
        zone_id:            zoneId,
        driver_id:          user.id,
        vehicle_id:         vehicleId,
        destination_region: destinationRegion,
        position,
        status:             isFirstLoader ? "loading" : "waiting",
      };
      if (isFirstLoader) {
        // loadq_load_minutes is the single source of truth for window length
        // (4h for the day's first loader in the 4–6am window, else 2h). The
        // watchdog uses the same RPC when it promotes the next driver.
        const loadMins = await this.loadMinutes(zoneId);
        insertPayload.load_start_at = now.toISOString();
        insertPayload.load_deadline = new Date(now.getTime() + loadMins * 60 * 1000).toISOString();
      }
      const { data, error } = await supabase
        .from("queue_entries")
        .insert(insertPayload)
        .select().single();
      if (!error) return { data };
      // Someone took this slot between our read and write — recompute & retry.
      // The morning raffle owns this line 05:00–07:00 (DB trigger loadq_raffle_block_selfjoin).
      if (error.message?.startsWith("raffle_in_progress")) return { error: "raffle_in_progress" };
      if (!isUniqueViolation(error) || attempt === 4) return { error: error.message };
    }
    return { error: "Couldn't reserve a queue spot — please try again." };
  },

  // Per-day load window in minutes for a zone (240 for the day's first loader
  // when they start in the 4–6am window, else 120). Falls back to 120 if the
  // RPC is unavailable.
  async loadMinutes(zoneId: string): Promise<number> {
    const { data, error } = await supabase.rpc("loadq_load_minutes", { p_zone: zoneId });
    return !error && typeof data === "number" ? data : 120;
  },

  // Report the driver's current GPS so the watchdog can tailor a release
  // message (near the zone vs. away). Best-effort; never throws.
  async reportLocation(lat: number, lng: number) {
    try { await supabase.rpc("loadq_report_location", { p_lat: lat, p_lng: lng }); }
    catch { /* best-effort */ }
  },

  async startLoading(entryId: string, zoneId?: string) {
    // Window check is done by the caller (which knows the zone) and by the
    // watchdog Edge Function. No global guard here so the watchdog's
    // auto-promotion (which already did a per-zone TZ check) is not blocked.
    const loadStart    = new Date();
    // An admin can pin a per-entry loading time (load_minutes_override). When
    // present it wins over the zone default so the driver's deadline matches
    // what the admin chose when adding them.
    const { data: ovr } = await supabase
      .from("queue_entries")
      .select("load_minutes_override")
      .eq("id", entryId)
      .maybeSingle();
    const override = (ovr as { load_minutes_override?: number | null } | null)?.load_minutes_override;
    const loadMins     = typeof override === "number" && override > 0
      ? override
      : (zoneId ? await this.loadMinutes(zoneId) : 120);
    const loadDeadline = new Date(loadStart.getTime() + loadMins * 60 * 1000);
    const { error } = await supabase
      .from("queue_entries")
      .update({
        status:        "loading",
        load_start_at: loadStart.toISOString(),
        load_deadline: loadDeadline.toISOString(),
        expiry_stage:  0,
        expiry_msg_at: null,
      })
      .eq("id", entryId);
    return { error: error?.message };
  },

  async updateSeatStates(entryId: string, seatStates: SeatStatus[], seated: number) {
    const { error } = await supabase
      .from("queue_entries")
      .update({ seat_states: seatStates, seats_boarded: seated })
      .eq("id", entryId);
    return { error: error?.message };
  },

  async confirmSeats(queueEntryId: string, seatsClaimed: number, confirmed: boolean, disputed: boolean) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { error: "Not authenticated" };
    const { data, error } = await supabase
      .from("seat_confirmations")
      .insert({ queue_entry_id: queueEntryId, confirming_driver_id: user.id, seats_claimed: seatsClaimed, confirmed, disputed })
      .select().single();
    if (confirmed) {
      await supabase.from("queue_entries").update({ seats_locked: seatsClaimed }).eq("id", queueEntryId);
    }
    return { data, error: error?.message };
  },

  // Change destination — only allowed within 1h of load_start_at AND when no
  // passengers have boarded yet. Re-positions at the back of the new sub-queue.
  async changeDestination(entry: QueueEntry, newDestination: string): Promise<{ error?: string }> {
    if ((entry.seats_boarded ?? 0) > 0) {
      return { error: "Can't change destination — passengers already boarded." };
    }
    if (entry.load_start_at) {
      const elapsed = Date.now() - new Date(entry.load_start_at).getTime();
      if (elapsed > 60 * 60 * 1000) {
        return { error: "Can't change destination — more than 1 hour since loading started." };
      }
    }
    // New position = back of the destination's sub-queue. Retry on a unique
    // violation in case another driver lands on the same slot concurrently.
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: maxRow } = await supabase
        .from("queue_entries").select("position")
        .eq("zone_id", entry.zone_id)
        .eq("destination_region", newDestination)
        .order("position", { ascending: false }).limit(1).maybeSingle();
      const newPos = (maxRow?.position ?? 0) + 1;
      const { error } = await supabase.from("queue_entries").update({
        destination_region: newDestination,
        position:           newPos,
      }).eq("id", entry.id);
      if (!error) return {};
      // The morning raffle owns this line 05:00–07:00 (DB trigger loadq_raffle_block_selfjoin).
      if (error.message?.startsWith("raffle_in_progress")) return { error: "raffle_in_progress" };
      if (!isUniqueViolation(error) || attempt === 4) return { error: error.message };
    }
    return { error: "Couldn't change destination — please try again." };
  },

  // Fire-and-forget watchdog invocation. Used by clients to force the
  // 2h/EOD enforcement immediately instead of waiting for the next cron tick.
  triggerWatchdog() {
    supabase.functions.invoke("queue-close-watchdog", { body: {} }).catch(() => {});
  },

  async leaveQueue(entryId: string) {
    // Driver asked to cancel — remove them completely so their card disappears
    // from the board immediately (RLS: queue_delete_own). Falls back to a
    // soft-end if the delete is blocked, so cancel never silently no-ops.
    const del = await supabase.from("queue_entries").delete().eq("id", entryId).select("id");
    if (del.error) {
      const upd = await supabase.from("queue_entries")
        .update({ status: "ended", end_reason: "cancelled" }).eq("id", entryId);
      return { error: upd.error?.message };
    }
    if (!del.data || del.data.length === 0) return { error: "Couldn't cancel — please try again." };
    return { error: undefined };
  },

  // Driver-initiated departure: log the session to loading_history, delete
  // their entry, then trigger the watchdog so the next waiting driver in the
  // same sub-queue is promoted without waiting for the next cron tick.
  async depart(entryId: string) {
    const { data: { user } } = await supabase.auth.getUser();
    // Read the entry first so we can log its details to history.
    const { data: entry } = await supabase
      .from("queue_entries")
      .select("driver_id, zone_id, destination_region, vehicle_id, load_start_at, seats_boarded")
      .eq("id", entryId).maybeSingle();

    if (entry && user && entry.driver_id === user.id) {
      await supabase.from("loading_history").insert({
        driver_id:          entry.driver_id,
        zone_id:            entry.zone_id,
        destination_region: entry.destination_region,
        vehicle_id:         entry.vehicle_id,
        load_start_at:      entry.load_start_at,
        ended_at:           new Date().toISOString(),
        end_reason:         "departed",
        seats_filled:       entry.seats_boarded ?? 0,
      });
    }

    // P96: persist for the day — mark ended instead of deleting.
    const { error } = await supabase
      .from("queue_entries")
      .update({ status: "ended", end_reason: "departed" })
      .eq("id", entryId);
    if (error) return { error: error.message };
    supabase.functions.invoke("queue-close-watchdog", { body: {} }).catch(() => {});
    return {};
  },

  // ── Admin queue controls (drivers.is_admin only; enforced server-side) ──────
  async isAdmin(): Promise<boolean> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { data } = await supabase.from("drivers").select("is_admin").eq("id", user.id).maybeSingle();
    return !!(data as { is_admin?: boolean } | null)?.is_admin;
  },
  async searchDrivers(query: string): Promise<{ id: string; full_name: string | null; phone: string | null }[]> {
    let q = supabase.from("drivers").select("id, full_name, phone").limit(30);
    const term = query.trim();
    if (term) q = q.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`);
    else q = q.order("full_name", { ascending: true });
    const { data } = await q;
    return (data as { id: string; full_name: string | null; phone: string | null }[]) || [];
  },
  // Full list of VERIFIED drivers for the admin "add driver" picker, each with
  // their primary vehicle (active first) for display. `query` filters by name
  // or phone; empty query returns the whole verified roster (name-ordered).
  async searchVerifiedDrivers(query: string): Promise<{
    id: string; full_name: string | null; phone: string | null; verified: boolean;
    vehicle: { make: string; model: string; seats: number } | null;
  }[]> {
    let q = supabase
      .from("drivers")
      .select("id, full_name, phone, verified")
      .eq("verified", true)
      .order("full_name", { ascending: true })
      .limit(100);
    const term = query.trim();
    if (term) q = q.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`);
    const { data } = await q;
    const drivers = (data as { id: string; full_name: string | null; phone: string | null; verified: boolean }[]) || [];
    if (drivers.length === 0) return [];
    // Pull each driver's primary vehicle in one query, then map to the row.
    const { data: vehicles } = await supabase
      .from("vehicles")
      .select("driver_id, make, model, seats, is_active")
      .in("driver_id", drivers.map(d => d.id));
    const byDriver = new Map<string, { make: string; model: string; seats: number }>();
    for (const v of (vehicles as { driver_id: string; make: string; model: string; seats: number; is_active: boolean }[] | null) || []) {
      const existing = byDriver.get(v.driver_id);
      if (!existing || v.is_active) byDriver.set(v.driver_id, { make: v.make, model: v.model, seats: v.seats });
    }
    return drivers.map(d => ({ ...d, vehicle: byDriver.get(d.id) ?? null }));
  },
  async adminAddToQueue(zoneId: string, destinationRegion: string | null, driverId: string, position?: number | null, minutes?: number | null) {
    const { error } = await supabase.rpc("loadq_admin_add", {
      p_zone: zoneId, p_dest: destinationRegion, p_driver_id: driverId, p_pos: position ?? null, p_minutes: minutes ?? null,
    });
    return { error: error?.message };
  },
  async adminMove(entryId: string, newPosition: number) {
    const { error } = await supabase.rpc("loadq_admin_move", { p_entry_id: entryId, p_new_pos: newPosition });
    return { error: error?.message };
  },
  async adminDepart(entryId: string, seats: number) {
    const { error } = await supabase.rpc("loadq_admin_depart", { p_entry_id: entryId, p_seats: seats });
    return { error: error?.message };
  },

  // ── Relocate (move people between locations) ────────────────────────────
  // Active drivers currently in a zone's line (any destination), with vehicle.
  async adminZoneActiveDrivers(zoneId: string): Promise<AdminQueueRow[]> {
    const { data } = await supabase
      .from("queue_entries")
      .select("id, zone_id, driver_id, position, status, seats_boarded, seats_locked, destination_region, driver:drivers(full_name, phone), vehicle:vehicles(make, model, seats)")
      .eq("zone_id", zoneId)
      .in("status", ["loading", "waiting", "standby"])
      .order("position", { ascending: true });
    const norm = (v: any) => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
    return ((data as any[]) ?? []).map((r) => ({ ...r, driver: norm(r.driver), vehicle: norm(r.vehicle) }));
  },
  async adminRelocateDriver(entryId: string, newZone: string, newDest: string | null, newPos: number | null, releasePassengers: boolean | null) {
    const { error } = await supabase.rpc("loadq_admin_relocate_driver", {
      p_entry_id: entryId, p_new_zone: newZone, p_new_dest: newDest, p_new_pos: newPos, p_release_passengers: releasePassengers,
    });
    return { error: error?.message };
  },
  async adminRelocatePassenger(passengerId: string, targetEntryId: string, seats: number | null) {
    const { error } = await supabase.rpc("loadq_admin_relocate_passenger", {
      p_passenger_id: passengerId, p_target_entry_id: targetEntryId, p_seats: seats,
    });
    return { error: error?.message };
  },
  async adminSearchPassengers(query: string): Promise<{ id: string; full_name: string | null; phone: string | null }[]> {
    let q = supabase.from("passengers").select("id, full_name, phone").order("full_name", { ascending: true }).limit(50);
    const term = query.trim();
    if (term) q = q.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`);
    const { data } = await q;
    return (data as { id: string; full_name: string | null; phone: string | null }[]) ?? [];
  },
  async adminPassengerReservation(passengerId: string): Promise<AdminPaxReservation | null> {
    const { data } = await supabase
      .from("seat_claims")
      .select("status, queue_entry:queue_entries(id, zone_id, destination_region, position, driver:drivers(full_name, phone))")
      .eq("passenger_id", passengerId)
      .in("status", ["pending", "confirmed"])
      .order("claimed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return null;
    const norm = (v: any) => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
    const qe = norm((data as any).queue_entry);
    if (qe) qe.driver = norm(qe.driver);
    return { claimStatus: (data as any).status, entry: qe };
  },

  // ── Queue hours (public.queue_window, single row id=1) ──────────────────────
  // Anon-readable; the app gates the Join window on these instead of hardcoded
  // hours. Defaults to {0,5,23} if the row/table is unavailable.
  async getQueueWindow(): Promise<{ register_open_hour: number; load_open_hour: number; close_hour: number }> {
    const fallback = { register_open_hour: 0, load_open_hour: 5, close_hour: 23 };
    try {
      const { data, error } = await supabase
        .from("queue_window")
        .select("register_open_hour, load_open_hour, close_hour")
        .eq("id", 1)
        .maybeSingle();
      if (error || !data) return fallback;
      const w = data as { register_open_hour: number; load_open_hour: number; close_hour: number };
      return {
        register_open_hour: w.register_open_hour ?? fallback.register_open_hour,
        load_open_hour:     w.load_open_hour     ?? fallback.load_open_hour,
        close_hour:         w.close_hour         ?? fallback.close_hour,
      };
    } catch { return fallback; }
  },
  async setQueueWindow(reg: number, load: number, close: number) {
    const { error } = await supabase.rpc("loadq_set_queue_window", { p_register: reg, p_load: load, p_close: close });
    return { error: error?.message };
  },

  subscribeToZone(zoneId: string, callback: (payload: any) => void) {
    const name = `zone-${zoneId}`;
    // Remove existing channel first to avoid duplicate error
    const existing = supabase.getChannels().find(ch => ch.topic === `realtime:${name}`);
    if (existing) supabase.removeChannel(existing);
    const channel = supabase
      .channel(name)
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_entries", filter: `zone_id=eq.${zoneId}` }, callback)
      .subscribe();
    return { unsubscribe: () => supabase.removeChannel(channel) };
  },
};
