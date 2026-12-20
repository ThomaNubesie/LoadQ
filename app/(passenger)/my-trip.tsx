import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, Alert, Linking, Platform, Image } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Star, MessageCircle, Phone, Navigation, Copy } from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { useStrings } from "../../hooks/useStrings";
import { Colors } from "../../constants/colors";
import { useNow } from "../../hooks/useNow";
import { PassengerBoardAPI, MyTrip, ratingLabel, vehicleLabel } from "../../services/passengerBoard";
import { PickupAPI, MyPickup } from "../../services/pickup";
import { ScheduledAPI, ScheduledRider } from "../../services/scheduled";
import { ReviewsAPI, UnratedTrip } from "../../services/reviews";
import { ParcelsAPI, MyParcel } from "../../services/parcels";
import { ParcelArt } from "../../components/LoadQArt";
import ReviewSheet from "../../components/ReviewSheet";
import { PassengersAPI } from "../../services/passengers";
import { getRegionName } from "../../constants/pricing";
import PassengerBottomNav from "../../components/PassengerBottomNav";
import SeatSvg from "../../components/SeatSvg";
import { getVehicleImageUrl } from "../../utils/vehicleImage";
import DriverTrackMap from "../../components/DriverTrackMap";

// Open turn-by-turn directions to the pickup zone (native maps → web fallback).
async function openDirections(dst: string) {
  const q = encodeURIComponent(dst);
  const web = `https://www.google.com/maps/dir/?api=1&destination=${q}`;
  const native = Platform.select({ ios: `http://maps.apple.com/?daddr=${q}&dirflg=d`, android: `google.navigation:q=${q}`, default: web })!;
  try { const ok = await Linking.canOpenURL(native); await Linking.openURL(ok ? native : web); }
  catch { try { await Linking.openURL(web); } catch { /* ignore */ } }
}

function countdown(iso: string | null, nowMs: number): string {
  if (!iso) return "—";
  const ms = new Date(iso).getTime() - nowMs;
  if (ms <= 0) return "0:00";
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function shortName(name?: string): string {
  if (!name) return "";
  const p = name.trim().split(/\s+/);
  return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0];
}
function initials(name?: string): string {
  if (!name) return "?";
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

export default function MyTripScreen() {
  const router = useRouter();
  const { t, lang } = useStrings();

  const [pickup, setPickup]   = useState<MyPickup | null>(null);
  const [scheduled, setScheduled] = useState<ScheduledRider[]>([]);
  const [unrated, setUnrated] = useState<UnratedTrip[]>([]);
  const [parcels, setParcels] = useState<MyParcel[]>([]);
  const [reviewing, setReviewing] = useState<UnratedTrip | null>(null);
  const [trip, setTrip]       = useState<MyTrip | null>(PassengerBoardAPI.cachedMyTrip());
  const [me, setMe]           = useState<{ id: string; name: string } | null>(null);
  const [loading, setLoading] = useState(!PassengerBoardAPI.cachedMyTrip());
  const [refreshing, setRefreshing] = useState(false);
  const [seatBusy, setSeatBusy] = useState(false);

  const load = useCallback(async () => {
    const [tr, pk, sc, ur, pc] = await Promise.all([PassengerBoardAPI.myTrip(), PickupAPI.myActivePickup(), ScheduledAPI.rider(), ReviewsAPI.unrated(), ParcelsAPI.mine()]);
    setTrip(tr); setPickup(pk); setScheduled(sc); setUnrated(ur);
    // Parcels: waiting to be dropped, or on a car in the last 3 days.
    setParcels(pc.filter((x) => x.status === "booked" || (x.status === "dropped" && Date.now() - new Date(x.created_at).getTime() < 3 * 86400000)));
  }, []);

  function cancelScheduled(r: ScheduledRider) {
    Alert.alert(
      lang === "fr" ? "Annuler ce trajet ?" : "Cancel this trip?",
      lang === "fr" ? "24 h+ avant : remboursement complet. Moins de 24 h : partiel (frais de 12,99 $ conservés + 50 %)." : "24h+ before: full refund. Under 24h: partial (keep the $12.99 fee + 50%).",
      [
        { text: lang === "fr" ? "Retour" : "Back", style: "cancel" },
        {
          text: lang === "fr" ? "Annuler le trajet" : "Cancel trip", style: "destructive", onPress: async () => {
            const res = await ScheduledAPI.cancel(r.request_id);
            if (res.error) { Alert.alert(lang === "fr" ? "Trajet" : "Trip", res.error); return; }
            const rc = ((res.refund_cents ?? 0) / 100).toFixed(2);
            Alert.alert(lang === "fr" ? "Trajet annulé" : "Trip cancelled",
              (res.tier === "full" ? (lang === "fr" ? "Remboursement complet" : "Full refund") : res.tier === "partial" ? (lang === "fr" ? "Remboursement partiel" : "Partial refund") : (lang === "fr" ? "Aucun remboursement" : "No refund")) + `: $${rc}` + (lang === "fr" ? " (par Interac)." : " (via Interac)."));
            await load();
          },
        },
      ],
    );
  }

  async function adjustSeats(delta: number) {
    if (!trip || seatBusy) return;
    const next = trip.seats + delta;
    if (next < 1) return;
    setSeatBusy(true);
    const { error } = await PassengerBoardAPI.updateSeats(trip.trip_id, next);
    setSeatBusy(false);
    if (error) { Alert.alert(t("myTripTitle"), error === "seats_full" ? t("errSeatsFull") : t("errReserve")); return; }
    await load();
  }

  async function copyInterac(v: string) {
    await Clipboard.setStringAsync(v);
    Alert.alert(t("copied"));
  }

  useEffect(() => {
    (async () => {
      const p = await PassengersAPI.getMe();
      if (p) setMe({ id: p.id, name: p.full_name });
      await load();
      setLoading(false);
    })();
  }, [load]);

  // Live updates on the caller's own trips (boarded / departed / expired).
  useEffect(() => {
    if (!me) return;
    const sub = PassengerBoardAPI.subscribeMyTrip(me.id, load);
    return () => { sub.unsubscribe(); };
  }, [me?.id, load]);

  const now = useNow(trip ? 1000 : 30000, !!trip);

  const onRefresh = useCallback(async () => { setRefreshing(true); await load(); setRefreshing(false); }, [load]);

  function confirmCancel() {
    if (!trip) return;
    Alert.alert(t("cancelReservationQ"), undefined, [
      { text: t("navMyTrip"), style: "cancel" },
      { text: t("cancelBtn"), style: "destructive", onPress: async () => { await PassengerBoardAPI.cancel(trip.trip_id); await load(); } },
    ]);
  }

  if (loading) {
    return <SafeAreaView style={s.screen} edges={["left", "right"]}><Text style={s.title}>{t("myTripTitle")}</Text><View style={s.center}><ActivityIndicator color={Colors.accentP} /></View><PassengerBottomNav /></SafeAreaView>;
  }

  // Active feeder pickup card (shown on My Trips + links to live tracking).
  const pickupCard = pickup ? (
    <TouchableOpacity
      onPress={() => router.push({ pathname: "/(passenger)/pickup-status" as any, params: { request_id: pickup.request_id } })}
      activeOpacity={0.85}
      style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.accentWarm, borderLeftWidth: 4, borderRadius: 15, padding: 14, marginBottom: 12 }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: Colors.accentWarmText, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" }}>
          {lang === "fr" ? "Ramassage" : "Pickup"}
        </Text>
        <Text style={{ color: Colors.t2, fontSize: 11, fontWeight: "800" }}>
          {pickup.driver?.name ? (lang === "fr" ? "En route" : "On the way") : (lang === "fr" ? "Attribution…" : "Finding driver…")}
        </Text>
      </View>
      <Text style={{ color: Colors.t1, fontSize: 15, fontWeight: "800", marginTop: 6 }}>
        {pickup.driver?.name ?? (lang === "fr" ? "Chauffeur en cours d'attribution" : "Driver being assigned")}
      </Text>
      {!!pickup.driver?.car && <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 2 }}>{pickup.driver.car}{pickup.driver.plate ? ` · ${pickup.driver.plate}` : ""}</Text>}
      <Text style={{ color: Colors.accentP, fontSize: 13, fontWeight: "800", marginTop: 10 }}>{(lang === "fr" ? "Voir le suivi" : "View tracking")} ›</Text>
    </TouchableOpacity>
  ) : null;

  const schedStatusText = (r: ScheduledRider) => {
    const fr = lang === "fr";
    switch (r.status) {
      case "en_route":  return fr ? "Chauffeur en route" : "Driver on the way";
      case "arrived":   return fr ? "Chauffeur arrivé" : "Driver arrived";
      case "picked_up": return fr ? "En route vers l'arrivée" : "On the way to drop-off";
      default:          return r.has_driver ? (fr ? "Chauffeur confirmé" : "Driver confirmed") : r.paid ? (fr ? "En attente d'un chauffeur" : "Awaiting a driver") : (fr ? "En attente de paiement" : "Awaiting payment");
    }
  };

  // Upcoming scheduled door-to-door trips (with cancel + refund policy).
  const scheduledCards = scheduled.length > 0 ? (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {scheduled.map((r) => (
        <View key={r.request_id} style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.accentWarm, borderLeftWidth: 4, borderRadius: 15, padding: 14 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: Colors.accentWarmText, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" }}>{lang === "fr" ? "Porte-à-porte" : "Door-to-door"}</Text>
            <Text style={{ color: Colors.t2, fontSize: 11, fontWeight: "800" }}>{new Date(r.scheduled_date + "T12:00:00").toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA", { weekday: "short", month: "short", day: "numeric" })}</Text>
          </View>
          <Text style={{ color: Colors.t1, fontSize: 14, fontWeight: "800", marginTop: 6 }} numberOfLines={1}>{r.origin} → {r.dropoff}</Text>
          <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 2 }}>
            {schedStatusText(r)} · ${(r.fare_cents / 100).toFixed(2)}{r.seats > 1 ? ` · ${r.seats} ${lang === "fr" ? "places" : "seats"}` : ""}
          </Text>
          {["en_route","arrived","picked_up"].includes(r.status) && r.driver_lat != null && r.pickup_lat != null && (
            <View style={{ marginTop: 10 }}>
              <DriverTrackMap
                driver={{ lat: r.driver_lat, lng: r.driver_lng as number }}
                pickup={r.status === "picked_up" && r.dropoff_lat != null ? { lat: r.dropoff_lat, lng: r.dropoff_lng as number } : { lat: r.pickup_lat, lng: r.pickup_lng as number }}
                height={160}
              />
            </View>
          )}
          {!!r.driver_name && (
            <Text style={{ color: Colors.t2, fontSize: 12, marginTop: 8 }}>{r.driver_name}</Text>
          )}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
            {!!r.driver_phone && ["en_route","arrived","picked_up"].includes(r.status) && (
              <>
                <TouchableOpacity onPress={() => Linking.openURL(`tel:${r.driver_phone}`)} activeOpacity={0.8} style={{ flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Phone size={14} color={Colors.accentP} /><Text style={{ color: Colors.accentP, fontWeight: "800", fontSize: 12 }}>{lang === "fr" ? "Appeler" : "Call"}</Text>
                </TouchableOpacity>
                {!!r.driver_id && (
                  <TouchableOpacity onPress={() => router.push({ pathname: "/(passenger)/thread", params: { id: r.driver_id, name: r.driver_name ?? "", phone: r.driver_phone ?? "" } } as any)} activeOpacity={0.8} style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: Colors.accentP, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                    <MessageCircle size={14} color={Colors.accentPText} /><Text style={{ color: Colors.accentPText, fontWeight: "800", fontSize: 12 }}>{lang === "fr" ? "Message" : "Message"}</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
            {!r.paid && (
              <TouchableOpacity onPress={() => router.push({ pathname: "/(passenger)/ride" as any, params: { edit_of: r.request_id, home: r.origin, dropoff: r.dropoff, dest: r.dest_region, date: r.scheduled_date, block: r.time_block ?? "", ptime: r.pickup_time ?? "", ride: r.ride_type ?? "share", seats: String(r.seats) } })} activeOpacity={0.8} style={{ backgroundColor: Colors.accentP, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Text style={{ color: Colors.accentPText, fontWeight: "800", fontSize: 12 }}>{lang === "fr" ? "Modifier / payer" : "Edit / pay"}</Text>
              </TouchableOpacity>
            )}
            {!["en_route","arrived","picked_up"].includes(r.status) && (
              <TouchableOpacity onPress={() => cancelScheduled(r)} activeOpacity={0.8} style={{ borderWidth: 1.5, borderColor: Colors.red, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 }}>
                <Text style={{ color: Colors.red, fontWeight: "800", fontSize: 12 }}>{lang === "fr" ? "Annuler" : "Cancel"}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ))}
    </View>
  ) : null;

  // Parcels booked in the app (2026-12-20): the drop-off code until it is dropped, then the driver and the estimated delivery.
  const pfr = lang === "fr";
  const pMoney = (c: number) => pfr ? `${(c / 100).toFixed(2).replace(".", ",")} $` : `$${(c / 100).toFixed(2)}`;
  const openLot = (p: MyParcel) => Linking.openURL(Platform.OS === "ios"
    ? `http://maps.apple.com/?daddr=${p.from_lat},${p.from_lng}`
    : `geo:0,0?q=${p.from_lat},${p.from_lng}(${encodeURIComponent(p.from_lot ?? "")})`);
  const askCancel = (p: MyParcel) => Alert.alert(pfr ? "Annuler ce colis ?" : "Cancel this parcel?", undefined, [
    { text: pfr ? "Non" : "No", style: "cancel" },
    { text: pfr ? "Oui, annuler" : "Yes, cancel", style: "destructive", onPress: async () => { await ParcelsAPI.cancel(p.id); load(); } }]);
  const parcelCards = parcels.length > 0 ? (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {parcels.map((p) => (
        <View key={p.id} style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: "#FF8A1A", borderLeftWidth: 4, borderRadius: 15, padding: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <ParcelArt size={36} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: "#B85A00", fontSize: 9.5, fontWeight: "800", letterSpacing: 1.2 }}>{pfr ? "COLIS" : "PARCEL"} · {p.code}</Text>
              <Text style={{ color: Colors.t1, fontSize: 14, fontWeight: "800", marginTop: 2 }} numberOfLines={1}>{p.from_lot} → {p.to_label}</Text>
              <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 1 }} numberOfLines={1}>{p.recipient_name} · {pMoney(p.price_cents)}</Text>
            </View>
          </View>
          {p.status === "booked" ? (
            <>
              <Text style={{ color: Colors.t2, fontSize: 12.5, marginTop: 9 }}>{pfr ? `Apportez-le à ${p.from_lot} et montrez le code ` : `Bring it to ${p.from_lot} and show the code `}<Text style={{ fontWeight: "900", color: Colors.t1 }}>{p.code}</Text>.</Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                {p.from_lat != null && p.from_lng != null && (
                  <TouchableOpacity onPress={() => openLot(p)} activeOpacity={0.8} style={{ backgroundColor: Colors.accentP, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                    <Text style={{ color: Colors.accentPText, fontWeight: "800", fontSize: 12 }}>{pfr ? "Itinéraire" : "Directions"}</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity onPress={() => askCancel(p)} activeOpacity={0.8} style={{ borderWidth: 1.5, borderColor: Colors.red, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 }}>
                  <Text style={{ color: Colors.red, fontWeight: "800", fontSize: 12 }}>{pfr ? "Annuler" : "Cancel"}</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <View style={{ marginTop: 9 }}>
              <Text style={{ color: Colors.t2, fontSize: 12.5 }}>
                {p.parcel_eta ? (pfr ? "En route" : "On the way") : (pfr ? "Déposé — dans la voiture" : "Dropped — in the car")}
                {p.parcel_eta ? ` · ${pfr ? "livraison estimée" : "estimated delivery"} ${new Date(p.parcel_eta).toLocaleTimeString(pfr ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit" })}` : ""}
              </Text>
              {!!p.driver_name && <Text style={{ color: Colors.t1, fontSize: 12.5, fontWeight: "800", marginTop: 4 }}>{p.driver_name}{p.vehicle ? ` · ${p.vehicle}` : ""}</Text>}
              {!!p.driver_phone && (
                <TouchableOpacity onPress={() => Linking.openURL(`tel:${p.driver_phone}`)} activeOpacity={0.8} style={{ alignSelf: "flex-start", marginTop: 8, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 12 }}>{pfr ? "Appeler le chauffeur" : "Call the driver"}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      ))}
    </View>
  ) : null;

  const reviewCards = unrated.length > 0 ? (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {unrated.map((u) => (
        <TouchableOpacity key={u.trip_ref} onPress={() => setReviewing(u)} activeOpacity={0.85}
          style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.yellow, borderRadius: 15, padding: 14, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Star size={22} color={Colors.yellow} fill={Colors.yellow} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: Colors.t1, fontSize: 14, fontWeight: "800" }}>{lang === "fr" ? "Évaluez votre trajet" : "Rate your trip"}</Text>
            <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 2 }} numberOfLines={1}>{u.counterparty ?? ""} · {u.origin} → {u.dropoff}</Text>
          </View>
          <Text style={{ color: Colors.accentP, fontWeight: "800", fontSize: 18 }}>›</Text>
        </TouchableOpacity>
      ))}
    </View>
  ) : null;

  if (!trip) {
    return (
      <SafeAreaView style={s.screen} edges={["left", "right"]}>
        <Text style={s.title}>{t("myTripTitle")}</Text>
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.accentP} />}>
          {reviewCards}
          {pickupCard}
          {scheduledCards}
          {parcelCards}
          {!pickup && scheduled.length === 0 && unrated.length === 0 && parcels.length === 0 && (
            <View style={s.center}><Text style={s.empty}>{t("noActiveTrip")}</Text><Text style={s.sub}>{t("noActiveTripSub")}</Text>
              <TouchableOpacity style={s.goBoard} onPress={() => router.replace("/(passenger)/home" as any)}><Text style={s.goBoardTxt}>{t("navBoard")}</Text></TouchableOpacity>
            </View>
          )}
        </ScrollView>
        {reviewing && <ReviewSheet visible onClose={() => setReviewing(null)} onDone={load} tripRef={reviewing.trip_ref} tripKind={reviewing.trip_kind} rateRole={reviewing.rate_role} counterparty={reviewing.counterparty} />}
        <PassengerBottomNav />
      </SafeAreaView>
    );
  }

  const rating  = ratingLabel(trip.rating_avg, trip.rating_avg == null ? 0 : 1); // my_trip omits count
  const boarding = trip.car_status === "loading";
  const boarded  = trip.status === "boarded";
  const vehicle  = vehicleLabel(trip);

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <Text style={s.title}>{t("myTripTitle")}</Text>
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.accentP} />}>

        {reviewCards}
        {pickupCard}
        {scheduledCards}
        {parcelCards}

        {trip.status === "held" && trip.hold_expires_at && (
          <View style={s.holdCard}>
            <Text style={s.holdLbl}>{t("seatsHeldLabel")}</Text>
            <Text style={s.holdTimer}>{countdown(trip.hold_expires_at, now)}</Text>
            <Text style={s.holdSub}>{t("untilBoard")}</Text>
          </View>
        )}

        {/* pickup zone + directions */}
        {(trip.zone_name || trip.zone_address) && (
          <View style={s.pickup}>
            <View style={{ flex: 1 }}>
              <Text style={s.pickupLbl}>{t("pickupZone")}</Text>
              <Text style={s.pickupName} numberOfLines={1}>{trip.zone_name ?? "—"}</Text>
              {!!trip.zone_address && <Text style={s.pickupAddr} numberOfLines={2}>{trip.zone_address}</Text>}
            </View>
            <TouchableOpacity style={s.dirBtn} onPress={() => openDirections(trip.zone_address || trip.zone_name || "")} activeOpacity={0.85}>
              <Navigation size={15} color={Colors.accentPText} /><Text style={s.dirBtnTxt}>{t("directions")}</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={[s.car, boarding && s.carHot]}>
          <View style={s.carTop}>
            {trip.avatar_url
              ? <Image source={{ uri: trip.avatar_url }} style={s.avatar} />
              : <View style={s.avatar}><Text style={s.avatarTxt}>{initials(trip.driver_name)}</Text></View>}
            <View style={{ flex: 1 }}>
              <View style={s.nameRow}>
                <Text style={s.name} numberOfLines={1}>{trip.driver_name}</Text>
                {!rating.isNew && <View style={s.ratingRow}><Star size={11} color={Colors.yellow} fill={Colors.yellow} /><Text style={s.rating}>{rating.stars}</Text></View>}
              </View>
              {!!vehicle && <Text style={s.vehicle} numberOfLines={1}>{vehicle}{trip.plate ? ` · ${trip.plate}` : ""}</Text>}
            </View>
          </View>

          {!!trip.make && (
            <Image
              source={{ uri: getVehicleImageUrl(trip.make || "", trip.model || "", trip.year ?? undefined, "side", trip.color || undefined) }}
              style={s.vehicleImg}
              resizeMode="contain"
            />
          )}

          <View style={s.statusRow}>
            <View style={[s.chip, boarding ? s.chipHot : s.chipWait]}>
              <Text style={[s.chipTxt, boarding ? s.chipTxtHot : s.chipTxtWait]}>
                {boarding ? `● ${t("boardingNow")}` : t("waitingToLoad")}
              </Text>
            </View>
          </View>

          <View style={s.rowSplit}>
            <View><Text style={s.metaLbl}>{t("yourSeats")}</Text><Text style={s.metaVal}>{t("heldN", { n: trip.seats })}</Text></View>
            <View style={{ alignItems: "flex-end" }}><Text style={s.metaLbl}>{getRegionName(trip.destination_region)}</Text><Text style={s.metaVal}>{boarded ? t("tripBoarded") : t("tripHeld")}</Text></View>
          </View>

          <View style={s.seatRow}>
            {Array.from({ length: Math.max(trip.vehicle_seats ?? trip.seats, trip.seats) }).map((_, i) => (
              <SeatSvg key={i} size="mini" filled={i < trip.seats} color={Colors.accentP} disabled />
            ))}
          </View>

          {trip.status === "held" && (
            <View style={s.adjustRow}>
              <Text style={s.adjustLbl}>{t("adjustSeats")}</Text>
              <View style={s.stepperCtrl}>
                <TouchableOpacity style={s.stepBtn} disabled={seatBusy || trip.seats <= 1} onPress={() => adjustSeats(-1)} activeOpacity={0.8}><Text style={s.stepBtnTxt}>−</Text></TouchableOpacity>
                <Text style={s.stepVal}>{seatBusy ? "…" : trip.seats}</Text>
                <TouchableOpacity style={s.stepBtn} disabled={seatBusy} onPress={() => adjustSeats(1)} activeOpacity={0.8}><Text style={s.stepBtnTxt}>+</Text></TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {/* driver Interac — shown once the driver confirms (boarded) */}
        {boarded && (
          <View style={s.interac}>
            <Text style={s.interacLbl}>{t("payDriverInterac")}</Text>
            {(trip.driver_interac_email || trip.driver_interac_phone) ? (
              <>
                {!!trip.driver_interac_email && (
                  <TouchableOpacity style={s.interacRow} onPress={() => copyInterac(trip.driver_interac_email!)} activeOpacity={0.7}>
                    <Text style={s.interacVal}>{trip.driver_interac_email}</Text><Copy size={15} color={Colors.t3} />
                  </TouchableOpacity>
                )}
                {!!trip.driver_interac_phone && (
                  <TouchableOpacity style={s.interacRow} onPress={() => copyInterac(trip.driver_interac_phone!)} activeOpacity={0.7}>
                    <Text style={s.interacVal}>{trip.driver_interac_phone}</Text><Copy size={15} color={Colors.t3} />
                  </TouchableOpacity>
                )}
                {trip.price_paid != null && <Text style={s.interacSub}>{t("interacSub", { total: `$${(trip.price_paid * trip.seats).toFixed(2).replace(/\.00$/, "")}` })}</Text>}
              </>
            ) : (
              <Text style={s.interacMissing}>{t("interacMissing")}</Text>
            )}
          </View>
        )}

        {/* boarding pass — driver taps "Board" to confirm this passenger */}
        <View style={s.pass}>
          <Text style={s.passTxt}>{t("showToDriver")} — <Text style={s.passName}>{shortName(me?.name)}</Text></Text>
          <Text style={s.passSub}>{t("driverConfirms")}</Text>
        </View>

        <View style={s.actions}>
          {trip.status === "held" && (
            <TouchableOpacity style={[s.btn, s.btnCancel]} onPress={confirmCancel}><Text style={s.btnCancelTxt}>{t("cancelBtn")}</Text></TouchableOpacity>
          )}
          {!!trip.driver_phone && (
            <TouchableOpacity style={[s.btn, s.btnCall]} onPress={() => Linking.openURL(`tel:${trip.driver_phone}`)}>
              <Phone size={16} color={Colors.t1} /><Text style={s.btnCallTxt}>{t("callDriver")}</Text>
            </TouchableOpacity>
          )}
          {!!trip.driver_id && (
            <TouchableOpacity style={[s.btn, s.btnMsg]} onPress={() => router.push({ pathname: "/(passenger)/thread", params: { id: trip.driver_id, name: trip.driver_name, phone: trip.driver_phone ?? "" } } as any)}>
              <MessageCircle size={16} color={Colors.accentPText} /><Text style={s.btnMsgTxt}>{t("messageDriver")}</Text>
            </TouchableOpacity>
          )}
        </View>

        {boarded && (
          <TouchableOpacity style={s.rateBtn}
            onPress={() => router.push({ pathname: "/(passenger)/rate", params: { tripId: trip.trip_id, driverName: trip.driver_name, dest: trip.destination_region } } as any)}>
            <Star size={15} color={Colors.accentP} fill={Colors.accentP} /><Text style={s.rateBtnTxt}>{t("rateRide")}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
      {reviewing && <ReviewSheet visible onClose={() => setReviewing(null)} onDone={load} tripRef={reviewing.trip_ref} tripKind={reviewing.trip_kind} rateRole={reviewing.rate_role} counterparty={reviewing.counterparty} />}
      <PassengerBottomNav />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen:   { flex: 1, backgroundColor: Colors.bg },
  title:    { color: Colors.t1, fontSize: 17, fontWeight: "800", padding: 16 },
  center:   { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  empty:    { color: Colors.t1, fontSize: 15, fontWeight: "700" },
  sub:      { color: Colors.t3, fontSize: 13, marginTop: 6, textAlign: "center" },
  goBoard:  { marginTop: 18, backgroundColor: Colors.accentP, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 26 },
  goBoardTxt: { color: Colors.accentPText, fontWeight: "800", fontSize: 13.5 },

  holdCard: { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.accentP, borderRadius: 14, padding: 14, alignItems: "center", marginBottom: 12 },
  holdLbl:  { color: Colors.accentP, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.3, textTransform: "uppercase" },
  holdTimer:{ color: Colors.t1, fontSize: 30, fontWeight: "800", marginTop: 3, fontVariant: ["tabular-nums"] },
  holdSub:  { color: Colors.t3, fontSize: 10.5, marginTop: 2 },

  car:      { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 15, padding: 13 },
  carHot:   { borderColor: Colors.accentP },
  carTop:   { flexDirection: "row", alignItems: "center", gap: 10 },
  vehicleImg:{ width: "100%", height: 88, marginTop: 10 },
  avatar:   { width: 38, height: 38, borderRadius: 19, backgroundColor: Colors.cardAlt, alignItems: "center", justifyContent: "center" },
  avatarTxt:{ color: Colors.t1, fontWeight: "800", fontSize: 14 },
  nameRow:  { flexDirection: "row", alignItems: "center", gap: 6 },
  name:     { color: Colors.t1, fontSize: 14, fontWeight: "700", flexShrink: 1 },
  vehicle:  { color: Colors.t3, fontSize: 11, marginTop: 2 },
  ratingRow:{ flexDirection: "row", alignItems: "center", gap: 2 },
  rating:   { color: Colors.yellow, fontSize: 11, fontWeight: "700" },
  statusRow:{ marginTop: 11 },
  chip:     { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  chipHot:  { backgroundColor: "rgba(76,130,240,0.16)" },
  chipWait: { backgroundColor: Colors.cardAlt },
  chipTxt:  { fontSize: 9.5, fontWeight: "800", letterSpacing: 0.5 },
  chipTxtHot:  { color: Colors.accentP },
  chipTxtWait: { color: Colors.t2 },
  rowSplit: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 12, paddingTop: 11 },
  metaLbl:  { color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1, textTransform: "uppercase" },
  metaVal:  { color: Colors.t1, fontSize: 15, fontWeight: "800", marginTop: 2 },

  pass:     { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderStyle: "dashed", borderRadius: 12, padding: 12, alignItems: "center", marginTop: 12 },
  passTxt:  { color: Colors.t2, fontSize: 12.5 },
  passName: { color: Colors.t1, fontWeight: "800" },
  passSub:  { color: Colors.t3, fontSize: 10, marginTop: 3 },

  pickup:   { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 12, marginBottom: 12 },
  pickupLbl:{ color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
  pickupName:{ color: Colors.t1, fontSize: 14.5, fontWeight: "800", marginTop: 2 },
  pickupAddr:{ color: Colors.t3, fontSize: 11, marginTop: 2 },
  dirBtn:   { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: Colors.accentP, borderRadius: 11, paddingVertical: 9, paddingHorizontal: 12 },
  dirBtnTxt:{ color: Colors.accentPText, fontWeight: "800", fontSize: 12.5 },

  seatRow:  { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 12, flexWrap: "wrap" },
  adjustRow:{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, borderTopWidth: 1, borderTopColor: Colors.border, paddingTop: 11 },
  adjustLbl:{ color: Colors.t2, fontSize: 12.5, fontWeight: "700" },
  stepperCtrl: { flexDirection: "row", alignItems: "center", gap: 14 },
  stepBtn:  { width: 32, height: 32, borderRadius: 8, backgroundColor: Colors.cardAlt, alignItems: "center", justifyContent: "center" },
  stepBtnTxt:{ color: Colors.t1, fontSize: 20, fontWeight: "800" },
  stepVal:  { color: Colors.t1, fontSize: 16, fontWeight: "800", minWidth: 20, textAlign: "center" },

  interac:  { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.green, borderRadius: 14, padding: 14, marginTop: 12 },
  interacLbl:{ color: Colors.green, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
  interacRow:{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 12, marginTop: 8 },
  interacVal:{ color: Colors.t1, fontSize: 14, fontWeight: "700" },
  interacSub:{ color: Colors.t2, fontSize: 11.5, marginTop: 8, lineHeight: 16 },
  interacMissing: { color: Colors.t3, fontSize: 12.5, marginTop: 8, lineHeight: 17 },

  actions:  { flexDirection: "row", gap: 9, marginTop: 12 },
  btn:      { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 },
  btnCancel:{ borderWidth: 1.5, borderColor: Colors.red },
  btnCancelTxt: { color: Colors.red, fontWeight: "800", fontSize: 13 },
  btnCall:  { borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.card },
  btnCallTxt:{ color: Colors.t1, fontWeight: "800", fontSize: 13 },
  btnMsg:   { backgroundColor: Colors.accentP },
  btnMsgTxt:{ color: Colors.accentPText, fontWeight: "800", fontSize: 13 },

  rateBtn:  { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 12, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, paddingVertical: 12 },
  rateBtnTxt: { color: Colors.t1, fontWeight: "800", fontSize: 13.5 },
});
