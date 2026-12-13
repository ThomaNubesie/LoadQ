import { useCallback, useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Image, Alert, Linking, TextInput, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import WorkPattern from "../../components/WorkPattern";
import DriverReviewsCard from "../../components/DriverReviewsCard";
import { useStrings } from "../../hooks/useStrings";
import { supabase } from "../../services/supabase";
import { Colors } from "../../constants/colors";
import VerifiedBadge from "../../components/VerifiedBadge";
import { ArrowLeft, CircleUserRound, MessageSquare, Save, Mail, Phone, Pencil, Printer, Ban, Hand, Trash2 } from "lucide-react-native";

type Role = "driver" | "passenger";

interface UserDetail {
  id:                  string;
  full_name:           string;
  email:               string | null;
  phone:               string | null;
  avatar_url:          string | null;
  dob:                 string | null;
  sex:                 string | null;
  verified:            boolean;
  blocked:             boolean;
  is_admin:            boolean;
  subscription_status: string | null;
  trial_ends_at:       string | null;
  trust_score:         number | null;
  created_at:          string;
}

interface ActivityItem {
  key:     string;
  when:    string;
  title:   string;
  detail?: string;
}

function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleDateString(); } catch { return "—"; }
}
function fmtWhen(iso: string) {
  const d = new Date(iso);
  const diffMs = Date.now() - d.getTime();
  const hours = Math.floor(diffMs / 3600000);
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString();
}

export default function AdminUserScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id, role } = useLocalSearchParams<{ id: string; role: Role }>();
  const isDriver = role === "driver";
  const { lang: uiLang } = useStrings(); const fr = uiLang === "fr";

  const [user, setUser]         = useState<UserDetail | null>(null);
  const [vehicle, setVehicle]   = useState<{ id: string; plate: string; make: string; model: string; year: number; color: string | null; seats: number } | null>(null);
  const [queueEntryId, setQueueEntryId] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [rating, setRating]     = useState<{ avg: number; count: number } | null>(null);
  const [loading, setLoading]   = useState(true);
  const [busy, setBusy]         = useState(false);
  const [editing, setEditing]   = useState(false);
  const [draft, setDraft]       = useState({ full_name: "", email: "", phone: "" });
  const [vehicleDraft, setVehicleDraft] = useState({ plate: "", make: "", model: "", year: "", color: "", seats: "" });
  const [showAddVehicle, setShowAddVehicle] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    if (isDriver) {
      const { data } = await supabase.from("drivers")
        .select("id, full_name, email, phone, avatar_url, dob, sex, verified, blocked, is_admin, subscription_status, trial_ends_at, trust_score, created_at")
        .eq("id", id).maybeSingle();
      if (data) setUser(data as UserDetail);

      const { data: veh } = await supabase.from("vehicles")
        .select("id, plate, make, model, year, color, seats")
        .eq("driver_id", id).eq("is_active", true).maybeSingle();
      setVehicle((veh as any) ?? null);

      const { data: qe } = await supabase.from("queue_entries")
        .select("id").eq("driver_id", id).maybeSingle();
      setQueueEntryId((qe as any)?.id ?? null);

      const { data: hist } = await supabase.from("loading_history")
        .select("id, zone_id, destination_region, ended_at, end_reason, seats_filled")
        .eq("driver_id", id)
        .order("ended_at", { ascending: false })
        .limit(20);
      setActivity((hist ?? []).map((h: any) => ({
        key: h.id, when: h.ended_at,
        title: `${h.zone_id} → ${h.destination_region ?? "—"}`,
        detail: `${h.seats_filled} seats · ${h.end_reason.replace("_", " ")}`,
      })));
    } else {
      const { data } = await supabase.from("passengers")
        .select("id, full_name, email, phone, avatar_url, dob, sex, blocked, created_at")
        .eq("id", id).maybeSingle();
      if (data) setUser({
        ...data as any,
        verified: false, is_admin: false,
        subscription_status: null, trial_ends_at: null, trust_score: null,
      });

      // Real door-to-door / on-demand trips live in loadq_ride_requests (not the
      // legacy `trips` table). Show completed + in-flight ones; skip the
      // requested/quoted/cancelled/expired noise.
      const { data: trips } = await supabase.from("loadq_ride_requests")
        .select("id, status, origin_address, dest_address, fare_cents, scheduled_date, created_at")
        .eq("passenger_id", id)
        .in("status", ["completed", "picked_up", "arrived", "en_route", "assigned", "paid"])
        .order("created_at", { ascending: false })
        .limit(20);
      setActivity((trips ?? []).map((t: any) => ({
        key: t.id, when: t.created_at,
        title: `${t.origin_address ?? "—"} → ${t.dest_address ?? "—"}`,
        detail: `${String(t.status).replace(/_/g, " ")} · ${t.scheduled_date ?? fmtDate(t.created_at)} · C$${(((t.fare_cents ?? 0)) / 100).toFixed(2)}`,
      })));

      // Star rating the passenger has received (SECURITY DEFINER RPC — RLS-safe).
      const { data: revs } = await supabase.rpc("loadq_reviews_for", { p_user: id, p_role: "passenger" });
      const list = (revs as { stars: number }[] | null) ?? [];
      if (list.length) setRating({ avg: list.reduce((sum, rv) => sum + (rv.stars ?? 0), 0) / list.length, count: list.length });
      else setRating(null);
    }
    setLoading(false);
  }, [id, isDriver]);

  useEffect(() => { load(); }, [load]);

  const toggleVerified = async () => {
    if (!user || !isDriver) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_driver_verified", { p_id: user.id, p_val: !user.verified });
    setBusy(false);
    if (error) { Alert.alert("Could not update", error.message); return; }
    setUser(u => u ? { ...u, verified: !u.verified } : u);
  };

  const toggleBlocked = async () => {
    if (!user) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_user_blocked", {
      p_id: user.id, p_table: isDriver ? "drivers" : "passengers", p_val: !user.blocked,
    });
    setBusy(false);
    if (error) { Alert.alert("Could not update", error.message); return; }
    setUser(u => u ? { ...u, blocked: !u.blocked } : u);
  };

  const sendEmail = () => {
    if (!user?.email) { Alert.alert("No email on file"); return; }
    Linking.openURL(`mailto:${user.email}?subject=LoadQ`);
  };

  const callPhone = () => {
    if (!user?.phone) { Alert.alert("No phone on file"); return; }
    Linking.openURL(`tel:${user.phone}`);
  };

  // Admin force-cancels every active reservation the passenger holds.
  const forceCancelReservations = () => {
    if (!user) return;
    Alert.alert(
      "Cancel all reservations?",
      "Withdraws every pending and confirmed seat reservation this passenger currently holds, freeing the seats for others.",
      [
        { text: "Keep", style: "cancel" },
        { text: "Cancel reservations", style: "destructive", onPress: async () => {
          setBusy(true);
          const { data, error } = await supabase.rpc("admin_cancel_passenger_claims", { p_id: user.id });
          setBusy(false);
          if (error) { Alert.alert("Could not cancel", error.message); return; }
          Alert.alert("Done", `${data ?? 0} reservation(s) cancelled.`);
          load();
        }},
      ],
    );
  };

  // Admin hard-deletes the passenger profile + owned data (auth login row is
  // kept so the same email can sign up fresh — matches self-delete behaviour).
  const deletePassenger = () => {
    if (!user) return;
    Alert.alert(
      "Delete this passenger?",
      "Permanently deletes their profile, trips, reservations and messages. Their login record is kept so the same email can sign up again. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: async () => {
          setBusy(true);
          const { error } = await supabase.rpc("admin_delete_passenger", { p_id: user.id });
          setBusy(false);
          if (error) { Alert.alert("Could not delete", error.message); return; }
          router.back();
        }},
      ],
    );
  };

  const openThread = () => {
    if (!user) return;
    router.push({ pathname: "/(app)/admin-thread" as any, params: { id: user.id, role, name: user.full_name } });
  };

  const startEdit = () => {
    if (!user) return;
    setDraft({
      full_name: user.full_name || "",
      email:     user.email     || "",
      phone:     user.phone     || "",
    });
    if (vehicle) {
      setVehicleDraft({
        plate: vehicle.plate || "",
        make:  vehicle.make  || "",
        model: vehicle.model || "",
        year:  String(vehicle.year || ""),
        color: vehicle.color || "",
        seats: String(vehicle.seats || ""),
      });
    }
    setEditing(true);
  };

  const cancelEdit = () => setEditing(false);

  const saveEdit = async () => {
    if (!user) return;
    setBusy(true);
    const { error } = await supabase.rpc("admin_update_user_basics", {
      p_id:        user.id,
      p_table:     isDriver ? "drivers" : "passengers",
      p_full_name: draft.full_name,
      p_email:     draft.email,
      p_phone:     draft.phone,
    });
    if (error) { setBusy(false); Alert.alert("Could not update", error.message); return; }
    setUser(u => u ? {
      ...u,
      full_name: draft.full_name.trim(),
      email:     draft.email.trim()  || null,
      phone:     draft.phone.trim()  || null,
    } : u);

    if (isDriver && vehicle) {
      const yearN  = parseInt(vehicleDraft.year,  10);
      const seatsN = parseInt(vehicleDraft.seats, 10);
      const { error: vErr } = await supabase.rpc("admin_update_vehicle_basics", {
        p_vehicle_id: vehicle.id,
        p_plate:      vehicleDraft.plate,
        p_make:       vehicleDraft.make,
        p_model:      vehicleDraft.model,
        p_year:       isNaN(yearN)  ? null : yearN,
        p_color:      vehicleDraft.color,
        p_seats:      isNaN(seatsN) ? null : seatsN,
      });
      if (vErr) { setBusy(false); Alert.alert("Could not update vehicle", vErr.message); return; }
      setVehicle(v => v ? {
        ...v,
        plate: vehicleDraft.plate.trim(),
        make:  vehicleDraft.make.trim(),
        model: vehicleDraft.model.trim(),
        year:  isNaN(yearN)  ? v.year  : yearN,
        color: vehicleDraft.color.trim() || null,
        seats: isNaN(seatsN) ? v.seats : seatsN,
      } : v);
    }
    setBusy(false);
    setEditing(false);
  };

  const openPrint = () => {
    if (!user) return;
    router.push({ pathname: "/(app)/admin-print-user" as any, params: { id: user.id, role } });
  };

  const removeFromQueue = () => {
    if (!queueEntryId) return;
    Alert.alert(
      "Remove from queue?",
      "This driver will be removed from their current queue entry. They can rejoin manually.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: async () => {
          setBusy(true);
          const { error } = await supabase.rpc("admin_remove_from_queue", { p_entry_id: queueEntryId });
          setBusy(false);
          if (error) { Alert.alert("Could not remove", error.message); return; }
          setQueueEntryId(null);
        }},
      ],
    );
  };

  const [newVehDraft, setNewVehDraft] = useState({ make: "", model: "", year: "", plate: "", color: "", seats: "" });
  const createVehicleForDriver = async () => {
    if (!user) return;
    if (!newVehDraft.make.trim() || !newVehDraft.model.trim() || !newVehDraft.plate.trim()) {
      Alert.alert("Required", "Make, model and plate are required.");
      return;
    }
    setBusy(true);
    const yearN  = parseInt(newVehDraft.year,  10);
    const seatsN = parseInt(newVehDraft.seats, 10);
    const { data, error } = await supabase.rpc("admin_create_vehicle_for_driver", {
      p_driver_id: user.id,
      p_make:      newVehDraft.make,
      p_model:     newVehDraft.model,
      p_year:      isNaN(yearN)  ? null : yearN,
      p_plate:     newVehDraft.plate,
      p_color:     newVehDraft.color,
      p_seats:     isNaN(seatsN) ? null : seatsN,
    });
    setBusy(false);
    if (error) { Alert.alert("Could not create vehicle", error.message); return; }
    setVehicle({
      id:    data as string,
      make:  newVehDraft.make.trim(),
      model: newVehDraft.model.trim(),
      year:  isNaN(yearN) ? new Date().getFullYear() : yearN,
      plate: newVehDraft.plate.trim(),
      color: newVehDraft.color.trim() || null,
      seats: isNaN(seatsN) ? 4 : seatsN,
    });
    setShowAddVehicle(false);
    setNewVehDraft({ make: "", model: "", year: "", plate: "", color: "", seats: "" });
  };

  if (loading || !user) {
    return (
      <SafeAreaView style={s.container} edges={["left", "right", "bottom"]}>
        <View style={s.header}>
          <TouchableOpacity onPress={() => router.back()}><ArrowLeft size={20} color={Colors.t2} strokeWidth={2} /></TouchableOpacity>
          <Text style={s.title}>User</Text><View style={{ width: 24 }} />
        </View>
        <Text style={s.empty}>{loading ? "Loading…" : "User not found"}</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container} edges={["left", "right", "bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()}><ArrowLeft size={20} color={Colors.t2} strokeWidth={2} /></TouchableOpacity>
        <Text style={s.title}>User</Text>
        <View style={{ width: 24 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 56 : 0}
      >
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 80 }} keyboardShouldPersistTaps="handled">
        <View style={s.hero}>
          {user.avatar_url
            ? <Image source={{ uri: user.avatar_url }} style={s.avatar} />
            : <View style={s.avatarPh}><CircleUserRound size={36} color={Colors.t1} strokeWidth={2} /></View>}
          <View style={s.nameRow}>
            <Text style={s.name}>{user.full_name || "(no name)"}</Text>
            {user.verified && <VerifiedBadge size={18} />}
          </View>
          <View style={s.chipRow}>
            <Text style={[s.chip, isDriver ? s.chipDriver : s.chipPassenger]}>
              {isDriver ? "DRIVER" : "PASSENGER"}
            </Text>
            {user.is_admin && <Text style={[s.chip, s.chipAdmin]}>ADMIN</Text>}
            {user.blocked && <Text style={[s.chip, s.chipBlocked]}>BLOCKED</Text>}
          </View>
        </View>

        {/* How often and on which weekdays he works (2026-12-08) — same block as the tablet profile */}
        {isDriver && <WorkPattern driverId={id} fr={fr} />}
        {isDriver && <DriverReviewsCard driverId={id} fr={fr} />}

        <View style={s.card}>
          {editing ? (
            <>
              <EditRow k="Name"  value={draft.full_name} onChange={v => setDraft(d => ({ ...d, full_name: v }))} />
              <EditRow k="Email" value={draft.email}     onChange={v => setDraft(d => ({ ...d, email: v }))} keyboardType="email-address" />
              <EditRow k="Phone" value={draft.phone}     onChange={v => setDraft(d => ({ ...d, phone: v }))} keyboardType="phone-pad" last />
            </>
          ) : (
            <>
              <Row k="Email" v={user.email || "—"} />
              <Row k="Phone" v={user.phone || "—"} />
              {/* Drivers only: a driver's DOB is on the licence we verify against. We no longer
                  collect or store one for passengers, so for them this row only ever read "—". */}
              {isDriver && <Row k="Date of birth" v={fmtDate(user.dob)} />}
              <Row k="Sex" v={user.sex || "—"} />
              <Row k="Joined" v={fmtDate(user.created_at)} />
              {isDriver && <Row k="Subscription" v={user.subscription_status || "—"} />}
              {isDriver && user.trial_ends_at && <Row k="Trial ends" v={fmtDate(user.trial_ends_at)} />}
              {isDriver && <Row k="Trust score" v={String(Math.round(user.trust_score ?? 0))} last />}
              {!isDriver && rating && <Row k="Rating" v={`${rating.avg.toFixed(1)} ★  (${rating.count} review${rating.count > 1 ? "s" : ""})`} last />}
            </>
          )}
        </View>

        {isDriver && !vehicle && !showAddVehicle && (
          <View style={s.card}>
            <Text style={s.sectionLabel}>VEHICLE</Text>
            <Text style={{ color: Colors.t3, fontSize: 13, marginVertical: 8 }}>
              This driver has no active vehicle. They can't join the queue until one is added.
            </Text>
            <TouchableOpacity
              style={[s.actionBtn, s.actAccent, { alignSelf: "stretch" }]}
              onPress={() => setShowAddVehicle(true)}
              activeOpacity={0.85}
            >
              <Text style={[s.actionText, s.txtAccent]}>+ Add vehicle for this driver</Text>
            </TouchableOpacity>
          </View>
        )}

        {isDriver && !vehicle && showAddVehicle && (
          <View style={s.card}>
            <Text style={s.sectionLabel}>NEW VEHICLE</Text>
            <EditRow k="Make"  value={newVehDraft.make}  onChange={v => setNewVehDraft(d => ({ ...d, make: v }))} />
            <EditRow k="Model" value={newVehDraft.model} onChange={v => setNewVehDraft(d => ({ ...d, model: v }))} />
            <EditRow k="Year"  value={newVehDraft.year}  onChange={v => setNewVehDraft(d => ({ ...d, year: v }))} keyboardType="phone-pad" />
            <EditRow k="Color" value={newVehDraft.color} onChange={v => setNewVehDraft(d => ({ ...d, color: v }))} />
            <EditRow k="Plate" value={newVehDraft.plate} onChange={v => setNewVehDraft(d => ({ ...d, plate: v }))} />
            <EditRow k="Seats" value={newVehDraft.seats} onChange={v => setNewVehDraft(d => ({ ...d, seats: v }))} keyboardType="phone-pad" last />
            <View style={s.actionGrid}>
              <TouchableOpacity style={[s.actionBtn, s.actAccent]} disabled={busy} onPress={createVehicleForDriver} activeOpacity={0.85}>
                <Text style={[s.actionText, s.txtAccent]}>{busy ? "Saving…" : "Create vehicle"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actionBtn, s.actNeutral]} disabled={busy} onPress={() => setShowAddVehicle(false)} activeOpacity={0.85}>
                <Text style={[s.actionText, s.txtT1]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {isDriver && vehicle && (
          <View style={s.card}>
            <Text style={s.sectionLabel}>VEHICLE</Text>
            {editing ? (
              <>
                <EditRow k="Make"  value={vehicleDraft.make}  onChange={v => setVehicleDraft(d => ({ ...d, make: v }))} />
                <EditRow k="Model" value={vehicleDraft.model} onChange={v => setVehicleDraft(d => ({ ...d, model: v }))} />
                <EditRow k="Year"  value={vehicleDraft.year}  onChange={v => setVehicleDraft(d => ({ ...d, year: v }))} keyboardType="phone-pad" />
                <EditRow k="Color" value={vehicleDraft.color} onChange={v => setVehicleDraft(d => ({ ...d, color: v }))} />
                <EditRow k="Plate" value={vehicleDraft.plate} onChange={v => setVehicleDraft(d => ({ ...d, plate: v }))} />
                <EditRow k="Seats" value={vehicleDraft.seats} onChange={v => setVehicleDraft(d => ({ ...d, seats: v }))} keyboardType="phone-pad" last />
              </>
            ) : (
              <>
                <Row k="Make/Model" v={`${vehicle.year} ${vehicle.make} ${vehicle.model}`} />
                <Row k="Color"      v={vehicle.color || "—"} />
                <Row k="Plate"      v={vehicle.plate || "—"} />
                <Row k="Seats"      v={String(vehicle.seats)} last />
              </>
            )}
          </View>
        )}

        {editing ? (
          <View style={s.actionGrid}>
            <TouchableOpacity style={[s.actionBtn, s.actAccent]} disabled={busy} onPress={saveEdit} activeOpacity={0.85}>
              {busy ? (
                <Text style={[s.actionText, s.txtAccent]}>Saving…</Text>
              ) : (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Save size={13} color={Colors.accent} strokeWidth={2} />
                  <Text style={[s.actionText, s.txtAccent]}>Save</Text>
                </View>
              )}
            </TouchableOpacity>
            <TouchableOpacity style={[s.actionBtn, s.actNeutral]} disabled={busy} onPress={cancelEdit} activeOpacity={0.85}>
              <Text style={[s.actionText, s.txtT1]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={s.actionGrid}>
            {isDriver && (
              <TouchableOpacity
                style={[s.actionBtn, user.verified ? s.actVerified : s.actNeutral]}
                disabled={busy}
                onPress={toggleVerified}
                activeOpacity={0.85}
              >
                <Text style={[s.actionText, user.verified ? s.txtGreen : s.txtT1]}>
                  {user.verified ? "✓ Verified" : "Verify"}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[s.actionBtn, user.blocked ? s.actBlocked : s.actNeutral]}
              disabled={busy}
              onPress={toggleBlocked}
              activeOpacity={0.85}
            >
              <Text style={[s.actionText, user.blocked ? s.txtRed : s.txtT1]}>
                {user.blocked ? "Unblock" : "Block"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.actionBtn, s.actNeutral]} onPress={sendEmail} activeOpacity={0.85}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Mail size={13} color={Colors.t1} strokeWidth={2} />
                <Text style={[s.actionText, s.txtT1]}>Email</Text>
              </View>
            </TouchableOpacity>
            {!!user.phone && (
              <TouchableOpacity style={[s.actionBtn, s.actNeutral]} onPress={callPhone} activeOpacity={0.85}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Phone size={13} color={Colors.t1} strokeWidth={2} />
                  <Text style={[s.actionText, s.txtT1]}>Call</Text>
                </View>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[s.actionBtn, s.actAccent]} onPress={openThread} activeOpacity={0.85}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <MessageSquare size={13} color={Colors.accent} strokeWidth={2} />
                <Text style={[s.actionText, s.txtAccent]}>Message</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={[s.actionBtn, s.actNeutral]} onPress={startEdit} activeOpacity={0.85}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Pencil size={13} color={Colors.t1} strokeWidth={2} />
                <Text style={[s.actionText, s.txtT1]}>Edit</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={[s.actionBtn, s.actNeutral]} onPress={openPrint} activeOpacity={0.85}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Printer size={13} color={Colors.t1} strokeWidth={2} />
                <Text style={[s.actionText, s.txtT1]}>Print</Text>
              </View>
            </TouchableOpacity>
            {isDriver && queueEntryId && (
              <TouchableOpacity
                style={[s.actionBtn, s.actBlocked]}
                disabled={busy}
                onPress={removeFromQueue}
                activeOpacity={0.85}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Ban size={13} color={Colors.red} strokeWidth={2} />
                  <Text style={[s.actionText, s.txtRed]}>Remove from queue</Text>
                </View>
              </TouchableOpacity>
            )}
            {!isDriver && (
              <TouchableOpacity
                style={[s.actionBtn, s.actBlocked]}
                disabled={busy}
                onPress={forceCancelReservations}
                activeOpacity={0.85}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Hand size={13} color={Colors.red} strokeWidth={2} />
                  <Text style={[s.actionText, s.txtRed]}>Cancel reservations</Text>
                </View>
              </TouchableOpacity>
            )}
            {!isDriver && (
              <TouchableOpacity
                style={[s.actionBtn, s.actBlocked]}
                disabled={busy}
                onPress={deletePassenger}
                activeOpacity={0.85}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Trash2 size={13} color={Colors.red} strokeWidth={2} />
                  <Text style={[s.actionText, s.txtRed]}>Delete passenger</Text>
                </View>
              </TouchableOpacity>
            )}
          </View>
        )}

        <Text style={s.sectionLabel}>{isDriver ? "LOADING HISTORY" : "TRIPS"}</Text>
        {activity.length === 0 ? (
          <Text style={s.empty}>No activity yet.</Text>
        ) : activity.map(a => (
          <View key={a.key} style={s.activityRow}>
            <View style={s.dot} />
            <View style={{ flex: 1 }}>
              <Text style={s.activityTitle}>{a.title}</Text>
              {a.detail && <Text style={s.activityDetail}>{a.detail}</Text>}
            </View>
            <Text style={s.activityWhen}>{fmtWhen(a.when)}</Text>
          </View>
        ))}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Row({ k, v, last }: { k: string; v: string; last?: boolean }) {
  return (
    <View style={[r.row, last && { borderBottomWidth: 0 }]}>
      <Text style={r.k}>{k}</Text>
      <Text style={r.v} numberOfLines={1}>{v}</Text>
    </View>
  );
}

function EditRow({
  k, value, onChange, keyboardType, last,
}: { k: string; value: string; onChange: (v: string) => void; keyboardType?: "default" | "email-address" | "phone-pad"; last?: boolean }) {
  return (
    <View style={[r.row, last && { borderBottomWidth: 0 }]}>
      <Text style={r.k}>{k}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        style={r.input}
        keyboardType={keyboardType || "default"}
        autoCapitalize={keyboardType === "email-address" ? "none" : "words"}
        placeholderTextColor={Colors.t3}
      />
    </View>
  );
}

const r = StyleSheet.create({
  row:   { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: Colors.border },
  k:     { color: Colors.t3, fontSize: 12, fontWeight: "600" },
  v:     { color: Colors.t1, fontSize: 13, fontWeight: "500", maxWidth: "60%", textAlign: "right" },
  input: { color: Colors.t1, fontSize: 13, fontWeight: "500", maxWidth: "60%", textAlign: "right", padding: 0, flex: 1, marginLeft: 8 },
});

const s = StyleSheet.create({
  container:    { flex: 1, backgroundColor: Colors.bg },
  header:       { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 0.5, borderBottomColor: Colors.border },
  back:         { fontSize: 20, color: Colors.t2, width: 24 },
  title:        { fontSize: 17, fontWeight: "700", color: Colors.t1 },
  hero:         { alignItems: "center", marginBottom: 16 },
  avatar:       { width: 88, height: 88, borderRadius: 44, backgroundColor: Colors.cardAlt, marginBottom: 10 },
  avatarPh:     { width: 88, height: 88, borderRadius: 44, backgroundColor: Colors.cardAlt, alignItems: "center", justifyContent: "center", marginBottom: 10 },
  nameRow:      { flexDirection: "row", alignItems: "center", gap: 8 },
  name:         { fontSize: 20, fontWeight: "800", color: Colors.t1 },
  chipRow:      { flexDirection: "row", gap: 6, marginTop: 8, flexWrap: "wrap", justifyContent: "center" },
  chip:         { fontSize: 10, fontWeight: "900", letterSpacing: 0.6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: "hidden" },
  chipDriver:   { color: Colors.accent, backgroundColor: Colors.accent+"22", borderWidth: 0.5, borderColor: Colors.accent+"55" },
  chipPassenger:{ color: Colors.blue,   backgroundColor: Colors.blue+"22",   borderWidth: 0.5, borderColor: Colors.blue+"55" },
  chipAdmin:    { color: Colors.green,  backgroundColor: Colors.green+"22",  borderWidth: 0.5, borderColor: Colors.green+"55" },
  chipBlocked:  { color: Colors.red,    backgroundColor: Colors.red+"22",    borderWidth: 0.5, borderColor: Colors.red+"55" },
  card:         { backgroundColor: Colors.card, borderRadius: 14, padding: 14, borderWidth: 0.5, borderColor: Colors.border, marginBottom: 16 },
  actionGrid:   { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 22 },
  actionBtn:    { flexBasis: "48%", flexGrow: 1, paddingVertical: 12, borderRadius: 10, alignItems: "center", borderWidth: 1 },
  actNeutral:   { backgroundColor: Colors.card,        borderColor: Colors.border },
  actVerified:  { backgroundColor: Colors.green+"18",  borderColor: Colors.green },
  actBlocked:   { backgroundColor: Colors.red+"18",    borderColor: Colors.red },
  actAccent:    { backgroundColor: Colors.accent+"18", borderColor: Colors.accent },
  actionText:   { fontSize: 13, fontWeight: "800" },
  txtT1:        { color: Colors.t1 },
  txtGreen:     { color: Colors.green },
  txtRed:       { color: Colors.red },
  txtAccent:    { color: Colors.accent },
  sectionLabel: { fontSize: 10, fontWeight: "800", color: Colors.t3, letterSpacing: 0.8, marginBottom: 10 },
  activityRow:  { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: 0.3, borderBottomColor: Colors.border },
  dot:          { width: 7, height: 7, borderRadius: 4, backgroundColor: Colors.accent },
  activityTitle:{ color: Colors.t1, fontSize: 13, fontWeight: "700" },
  activityDetail:{ color: Colors.t3, fontSize: 11, marginTop: 2 },
  activityWhen: { color: Colors.t3, fontSize: 11 },
  empty:        { color: Colors.t3, textAlign: "center", marginTop: 30, fontSize: 13 },
});
