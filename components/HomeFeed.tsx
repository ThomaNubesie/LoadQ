// Bottom of the passenger home (Thomas, 2026-12-20; mockup ~/Downloads/loadq-home-bottom-fill.html).
// In this order: 1. the client's next booking (lot seat, door-to-door, parcel)
//                2. live departures at the nearest lot (car picture, seats, price, Book → the booking sheet)
//                3. when no car is in line: usual loading times + invite a friend (points)
import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, Image, Share, AppState } from "react-native";
import { useRouter } from "expo-router";
import { useStrings } from "../hooks/useStrings";
import { useZones } from "../hooks/useZones";
import { Colors } from "../constants/colors";
import { getDestinationsFrom, getRegionName } from "../constants/pricing";
import { tryGetUserLocation } from "../utils/gpsTimeout";
import { getVehicleImageUrl } from "../utils/vehicleImage";
import { PassengerBoardAPI, BoardCar, MyTrip, formatFare, ratingLabel, vehicleLabel } from "../services/passengerBoard";
import { ScheduledAPI, ScheduledRider, TIME_BLOCKS } from "../services/scheduled";
import { ParcelsAPI, MyParcel } from "../services/parcels";
import { usePoints } from "./PointsCard";
import { VanArt, ParcelArt } from "./LoadQArt";

const ORANGE = "#FF8A1A";
type Next = { kind: "seat"; trip: MyTrip } | { kind: "door"; r: ScheduledRider } | { kind: "parcel"; p: MyParcel } | null;

// zoneId: a lot the rider tapped on the home map (2026-12-24). It replaces the automatic "nearest lot" choice.
export default function HomeFeed({ zoneId }: { zoneId?: string | null } = {}) {
  const router = useRouter();
  const { t, lang } = useStrings();
  const fr = lang === "fr";
  const { zones } = useZones();
  const { p: pts } = usePoints();
  const [next, setNext] = useState<Next>(null);
  const [zone, setZone] = useState<{ id: string; name: string; region: string } | null>(null);
  const [dest, setDest] = useState<string | null>(null);
  const [cars, setCars] = useState<BoardCar[] | null>(null);
  // When the nearest lot has no car, the nearest lot that has one is shown instead (Thomas, 2026-12-20).
  const [nearest, setNearest] = useState<{ name: string } | null>(null);
  const [km, setKm] = useState<number | null>(null);
  const picked = useRef<string | null>(null);

  // 1. next booking
  const loadNext = useCallback(async () => {
    const [trip, sched, parcels] = await Promise.all([PassengerBoardAPI.myTrip(), ScheduledAPI.rider(), ParcelsAPI.mine()]);
    if (trip) return setNext({ kind: "seat", trip });
    const d = sched.find((r) => r.status !== "cancelled");
    if (d) return setNext({ kind: "door", r: d });
    const pc = parcels.find((x) => x.status === "booked" || (x.status === "dropped" && Date.now() - new Date(x.created_at).getTime() < 2 * 86400000));
    setNext(pc ? { kind: "parcel", p: pc } : null);
  }, []);

  // 2. lots by distance (GPS; else the list order). The first one with a car in line wins; if none has a car, the
  //    nearest is kept so the "usual times" card points at it. Main destination as on the board: Montréal first.
  const mainDest = (region: string) => { const ds = getDestinationsFrom(region) as string[]; return ds.includes("montreal") ? "montreal" : ds[0] ?? null; };
  useEffect(() => {
    if (!zones.length) return;
    let alive = true;
    (async () => {
      const loc = await tryGetUserLocation(4000);
      const here = loc ? { lat: loc.coords.latitude, lng: loc.coords.longitude } : null;
      const dist = (z: { latitude: number; longitude: number }) => {
        if (!here) return null;
        const R = 6371, dLa = (z.latitude - here.lat) * Math.PI / 180, dLo = (z.longitude - here.lng) * Math.PI / 180;
        const h = Math.sin(dLa / 2) ** 2 + Math.cos(here.lat * Math.PI / 180) * Math.cos(z.latitude * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(h));
      };
      const ordered = zones.map((z) => ({ z, d: dist(z) })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
      if (!alive || !ordered.length) return;
      const first = ordered[0];
      // Nearby only (within 60 km of the nearest): a lot in another city is not "next door".
      const near = ordered.filter((o) => o.d == null || first.d == null || o.d - first.d <= 60).slice(0, 4);
      for (const o of near) {
        const d = mainDest(o.z.region);
        if (!d) continue;
        const list = await PassengerBoardAPI.board(o.z.id, d);
        if (!alive) return;
        if (picked.current) return;   // the rider tapped a lot meanwhile — theirs wins
        if (list.length) {
          setZone({ id: o.z.id, name: o.z.name, region: o.z.region }); setDest(d); setCars(list);
          setNearest(o.z.id === first.z.id ? null : { name: first.z.name }); setKm(o.d);
          return;
        }
      }
      if (picked.current) return;
      setZone({ id: first.z.id, name: first.z.name, region: first.z.region }); setDest(mainDest(first.z.region)); setCars([]);
      setNearest(null); setKm(first.d);
    })();
    return () => { alive = false; };
  }, [zones.length]);

  // A lot tapped on the map: show that lot's departures, even if it has no car right now.
  useEffect(() => {
    if (!zoneId) return;
    const z = zones.find((x) => x.id === zoneId);
    if (!z) return;
    picked.current = zoneId;
    const d = mainDest(z.region);
    setZone({ id: z.id, name: z.name, region: z.region }); setDest(d); setNearest(null); setKm(null);
    const cached = d ? PassengerBoardAPI.cachedBoard(z.id, d) : null;
    setCars(cached ?? null);
    if (d) PassengerBoardAPI.board(z.id, d).then((list) => { if (picked.current === zoneId) setCars(list); });
    else setCars([]);
  }, [zoneId, zones.length]);
  const loadCars = useCallback(async () => {
    if (!zone || !dest) return;
    const cached = PassengerBoardAPI.cachedBoard(zone.id, dest);
    if (cached) setCars(cached);
    setCars(await PassengerBoardAPI.board(zone.id, dest));
  }, [zone?.id, dest]);

  useEffect(() => { loadNext(); }, [loadNext]);
  useEffect(() => {
    if (!zone || !dest) return;
    loadCars();
    const sub = PassengerBoardAPI.subscribeBoard(zone.id, loadCars);
    return () => { sub.unsubscribe(); };
  }, [zone?.id, dest, loadCars]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") { loadNext(); loadCars(); } });
    return () => sub.remove();
  }, [loadNext, loadCars]);

  const goTrip = () => router.push("/(passenger)/my-trip" as any);
  const openBoard = (reserve?: string) => zone && router.push({ pathname: "/(passenger)/board" as any, params: { zoneId: zone.id, ...(dest ? { dest } : {}), ...(reserve ? { reserve } : {}) } });
  const blockLabel = (v: string | null) => { const b = TIME_BLOCKS.find((x) => x.value === v); return b ? (fr ? b.fr : b.en) : ""; };
  const day = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString(fr ? "fr-CA" : "en-CA", { weekday: "long", day: "numeric", month: "short" });
  const shown = (cars ?? []).slice(0, 2);
  const invite = () => {
    if (!pts?.invite_link) return;
    const n = Number(pts.rules?.referral ?? 0).toLocaleString(fr ? "fr-CA" : "en-CA");
    Share.share({ message: t("ptsInviteMsg", { n, link: pts.invite_link }) }).catch(() => {});
  };

  return (
    <View style={{ marginTop: 4 }}>
      {/* 1. next booking */}
      {next && (
        <>
          <Sec title={fr ? "Votre prochain voyage" : "Your next trip"} link={fr ? "Mon voyage ›" : "My trip ›"} onLink={goTrip} />
          <TouchableOpacity style={[s.card, s.mine]} onPress={goTrip} activeOpacity={0.85}>
            <View style={s.ct}>
              {next.kind === "parcel" ? <ParcelArt size={36} /> : <CarPic make={next.kind === "seat" ? next.trip.make : null} model={next.kind === "seat" ? next.trip.model : null} color={null} />}
              <View style={{ flex: 1 }}>
                {next.kind === "seat" && (<>
                  <Text style={s.cT} numberOfLines={1}>{fr ? "Votre place" : "Your seat"} · {getRegionName(next.trip.destination_region)}</Text>
                  <Text style={s.cM} numberOfLines={1}>{next.trip.driver_name}{next.trip.car_status === "loading" ? (fr ? " · en chargement" : " · loading now") : ""}</Text>
                </>)}
                {next.kind === "door" && (<>
                  <Text style={s.cT} numberOfLines={1}>{fr ? "Porte-à-porte" : "Door-to-door"} · {day(next.r.scheduled_date)}</Text>
                  <Text style={s.cM} numberOfLines={1}>{blockLabel(next.r.time_block)}{next.r.driver_name ? ` · ${next.r.driver_name}` : (fr ? " · chauffeur à venir" : " · driver to come")}</Text>
                </>)}
                {next.kind === "parcel" && (<>
                  <Text style={s.cT} numberOfLines={1}>{fr ? "Colis" : "Parcel"} {next.p.code} · {next.p.to_label}</Text>
                  <Text style={s.cM} numberOfLines={1}>{next.p.status === "booked" ? (fr ? `À déposer à ${next.p.from_lot}` : `Drop it at ${next.p.from_lot}`) : (next.p.driver_name ? `${fr ? "Avec" : "With"} ${next.p.driver_name}` : (fr ? "Déposé" : "Dropped"))}</Text>
                </>)}
              </View>
              <View style={[s.btn, s.btnDark]}><Text style={s.btnT}>{fr ? "Voir" : "View"}</Text></View>
            </View>
          </TouchableOpacity>
        </>
      )}

      {/* 2. live departures */}
      {zone && shown.length > 0 && (
        <>
          <Sec title={`${fr ? "Départs maintenant" : "Leaving now"} · ${zone.name}`} link={fr ? "Tout voir ›" : "See all ›"} onLink={() => openBoard()} />
          {nearest && (
            <Text style={s.alt}>{fr ? `Aucune voiture à ${nearest.name} — voici le stationnement le plus proche avec des voitures` : `No car at ${nearest.name} — here is the nearest lot with cars`}{km != null ? ` (${km < 10 ? km.toFixed(1) : Math.round(km)} km)` : ""}.</Text>
          )}
          {shown.map((c) => {
            const r = ratingLabel(c.rating_avg, c.rating_count);
            const loading = c.status === "loading";
            return (
              <View key={c.queue_entry_id} style={s.card}>
                <View style={s.ct}>
                  <CarPic make={c.make} model={c.model} color={c.color} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.cT} numberOfLines={1}>→ {getRegionName(dest)} · {c.driver_name}</Text>
                    <Text style={s.cM} numberOfLines={1}>{vehicleLabel(c)}{r.isNew ? (fr ? " · nouveau" : " · new") : ` · ★ ${r.stars}`}</Text>
                  </View>
                  <Text style={s.price}>{formatFare(c.fare_cents)}</Text>
                </View>
                {loading && (
                  <View style={s.seats}>
                    {Array.from({ length: Math.min(c.seats, 8) }).map((_, i) => <View key={i} style={[s.st, i < c.seats - c.seats_left && s.stF]} />)}
                    <Text style={s.seatT}>{c.seats_left} {fr ? (c.seats_left > 1 ? "places libres" : "place libre") : (c.seats_left > 1 ? "seats left" : "seat left")}</Text>
                  </View>
                )}
                <View style={s.row}>
                  <Text style={[s.pill, loading ? s.pillLive : s.pillQ]}>{loading ? (fr ? "● EN CHARGEMENT" : "● LOADING NOW") : (fr ? "SUIVANT" : "NEXT")}</Text>
                  {c.seats_left > 0 && (
                    <TouchableOpacity style={[s.btn, !loading && s.btnDark]} onPress={() => openBoard(c.queue_entry_id)} activeOpacity={0.85}>
                      <Text style={s.btnT}>{loading ? (fr ? "Réserver" : "Book") : (fr ? "Pré-réserver" : "Pre-book")}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })}
        </>
      )}

      {/* 3. nothing in line: usual times + invite */}
      {zone && cars !== null && shown.length === 0 && (
        <>
          <Sec title={fr ? "Pas de voiture en file" : "No car in line"} />
          <TouchableOpacity style={s.times} activeOpacity={0.85}
            onPress={() => router.push({ pathname: "/(passenger)/loading-times" as any, params: { zoneId: zone.id, zoneName: zone.name, dest: dest ? getRegionName(dest) : "" } })}>
            <Text style={s.timesT}>{zone.name}{dest ? ` → ${getRegionName(dest)}` : ""} : {fr ? "voyez quand les voitures partent d'habitude." : "see when cars usually leave."}</Text>
            <Text style={s.link}>{fr ? "Voir les heures ›" : "See the times ›"}</Text>
          </TouchableOpacity>
        </>
      )}
      {pts?.invite_link && (shown.length === 0 && cars !== null) && (
        <>
          <Sec title={fr ? "Gagnez des points" : "Earn points"} />
          <TouchableOpacity style={s.invite} onPress={invite} activeOpacity={0.85}>
            <ParcelArt size={30} />
            <View style={{ flex: 1 }}>
              <Text style={s.invT}>{fr ? "Invitez un ami" : "Invite a friend"}</Text>
              <Text style={s.invS}>{fr ? `Il s'inscrit, vous gagnez ${Number(pts.rules?.referral ?? 0).toLocaleString("fr-CA")} pts` : `They sign up, you earn ${Number(pts.rules?.referral ?? 0).toLocaleString("en-CA")} pts`}</Text>
            </View>
            <View style={s.btn}><Text style={s.btnT}>{fr ? "Partager" : "Share"}</Text></View>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

function Sec({ title, link, onLink }: { title: string; link?: string; onLink?: () => void }) {
  return (
    <View style={s.sec}>
      <Text style={s.secT} numberOfLines={1}>{title}</Text>
      {!!link && <Text style={s.secL} onPress={onLink}>{link}</Text>}
    </View>
  );
}

function CarPic({ make, model, color }: { make: string | null; model: string | null; color: string | null }) {
  const [bad, setBad] = useState(false);
  if (!make || bad) return <VanArt width={58} height={31} />;
  return <Image source={{ uri: getVehicleImageUrl(make, model || "", undefined, "side", color || undefined) }} style={{ width: 58, height: 31 }} resizeMode="contain" onError={() => setBad(true)} />;
}

const s = StyleSheet.create({
  sec: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginTop: 16, marginBottom: 7, gap: 8 },
  secT: { color: Colors.t1, fontSize: 14, fontWeight: "900", flex: 1 },
  secL: { color: Colors.accentWarmText, fontSize: 12, fontWeight: "800" },
  alt: { color: Colors.t2, fontSize: 11.5, marginTop: -3, marginBottom: 7, lineHeight: 16 },
  card: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 11, marginBottom: 8 },
  mine: { borderWidth: 2, borderColor: ORANGE },
  ct: { flexDirection: "row", alignItems: "center", gap: 10 },
  cT: { color: Colors.t1, fontSize: 13.5, fontWeight: "900" },
  cM: { color: Colors.t2, fontSize: 11.5, marginTop: 2 },
  price: { color: Colors.t1, fontSize: 15, fontWeight: "900" },
  seats: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 8 },
  st: { width: 12, height: 12, borderRadius: 3, borderWidth: 1.5, borderColor: ORANGE },
  stF: { backgroundColor: ORANGE },
  seatT: { color: Colors.t2, fontSize: 11, fontWeight: "700", marginLeft: 5 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
  pill: { fontSize: 10.5, fontWeight: "900", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: "hidden" },
  pillLive: { backgroundColor: "#E6F6EA", color: "#12A150" },
  pillQ: { backgroundColor: Colors.surface, color: Colors.t2 },
  btn: { backgroundColor: ORANGE, borderRadius: 9, paddingHorizontal: 13, paddingVertical: 7 },
  btnDark: { backgroundColor: "#15171C" },
  btnT: { color: "#fff", fontWeight: "900", fontSize: 12.5 },
  times: { backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 13, padding: 11 },
  timesT: { color: Colors.t2, fontSize: 12.5, lineHeight: 17 },
  link: { color: Colors.accentWarmText, fontSize: 12, fontWeight: "800", marginTop: 4 },
  invite: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#15171C", borderRadius: 14, padding: 12 },
  invT: { color: "#fff", fontSize: 13.5, fontWeight: "900" },
  invS: { color: "#fff", opacity: 0.85, fontSize: 11.5, marginTop: 2 },
});
