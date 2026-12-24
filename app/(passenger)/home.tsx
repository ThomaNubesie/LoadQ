// Client home, Uber-style (Thomas, 2026-12-20; mockup ~/Downloads/loadq-client-home-uber-style.html).
// Map on top with the LoadQ lots; below it "Where to?", recent places, and four picture tiles:
// Door-to-door (ride.tsx) · Seat at a lot (board.tsx, the car list) · Parcel · Reserve.
// Replaces the board as the passenger landing screen; the board stays as the "seat at a lot" screen.
import { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import MapView, { Marker, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from "react-native-maps";
import { Search, Clock, MessageSquare, ChevronRight } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { useZones } from "../../hooks/useZones";
import { tryGetUserLocation } from "../../utils/gpsTimeout";
import { ScheduledAPI } from "../../services/scheduled";
import { PassengersAPI } from "../../services/passengers";
import { PointsPill } from "../../components/PointsCard";
import PassengerBottomNav from "../../components/PassengerBottomNav";
import RateTripSheet from "../../components/RateTripSheet";
import HomeFeed from "../../components/HomeFeed";
import { HouseArt, LotArt, ParcelArt, CalendarArt } from "../../components/LoadQArt";

const ORANGE = "#FF8A1A";
const shortAddr = (a: string) => a.split(",").slice(0, 2).join(",").trim();

export default function PassengerHome() {
  const router = useRouter();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const { zones } = useZones();
  const [first, setFirst] = useState<string>("");
  const [recent, setRecent] = useState<{ address: string; region: string | null }[]>([]);
  const [me, setMe] = useState<{ latitude: number; longitude: number } | null>(null);
  // 2026-12-24 (Thomas): tapping a lot's pin keeps the rider on home, centres the map on it and shows that lot below.
  const [picked, setPicked] = useState<string | null>(null);
  const mapRef = useRef<MapView>(null);
  const scrollRef = useRef<ScrollView>(null);
  const feedY = useRef(0);
  const pick = (z: { id: string; latitude: number; longitude: number }) => {
    setPicked(z.id);
    mapRef.current?.animateToRegion({ latitude: z.latitude, longitude: z.longitude, latitudeDelta: 0.03, longitudeDelta: 0.03 }, 400);
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, feedY.current - 8), animated: true }), 150);
  };

  useEffect(() => {
    PassengersAPI.getMe().then((p) => setFirst(((p?.full_name ?? "").trim().split(/\s+/)[0]) || ""));
    ScheduledAPI.places().then((pl) => setRecent(pl.recent.slice(0, 2)));
    tryGetUserLocation(4000).then((loc) => { if (loc) setMe({ latitude: loc.coords.latitude, longitude: loc.coords.longitude }); });
  }, []);

  // Centre on the rider, else on the first LoadQ lot; no hard-coded coordinates.
  const center = me ?? (zones[0] ? { latitude: zones[0].latitude, longitude: zones[0].longitude } : null);
  const region = useMemo(() => center ? ({ ...center, latitudeDelta: 0.06, longitudeDelta: 0.06 }) : undefined, [center?.latitude, center?.longitude]);

  const goRide = (extra?: Record<string, string>) => router.push({ pathname: "/(passenger)/ride" as any, params: extra ?? {} });
  const parcel = () => router.push("/(passenger)/parcel" as any);

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <View style={s.mapBox}>
        <MapView ref={mapRef} style={StyleSheet.absoluteFill} provider={Platform.OS === "android" ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
          key={center ? `${center.latitude.toFixed(3)},${center.longitude.toFixed(3)}` : "none"} initialRegion={region} showsUserLocation showsMyLocationButton={false} toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}>
          {zones.map((z) => <Marker key={z.id} coordinate={{ latitude: z.latitude, longitude: z.longitude }} title={z.name} pinColor={ORANGE}
            tracksViewChanges={false} onPress={() => pick(z)} />)}
        </MapView>
        <View style={s.mapTop} pointerEvents="box-none">
          <PointsPill />
          <TouchableOpacity onPress={() => router.push("/(passenger)/messages" as any)} style={s.round} activeOpacity={0.8} hitSlop={8}>
            <MessageSquare size={19} color="#15171C" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={s.sheet}>
        <ScrollView ref={scrollRef} contentContainerStyle={{ padding: 16, paddingTop: 10, paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
          <View style={s.grab} />
          <Text style={s.hello}>{first ? (fr ? `Bonjour ${first}, où allez-vous ?` : `Hi ${first}, where to?`) : (fr ? "Où allez-vous ?" : "Where to?")}</Text>

          <TouchableOpacity style={s.where} onPress={() => goRide()} activeOpacity={0.85}>
            <Search size={19} color={Colors.t1} strokeWidth={2.6} />
            <Text style={s.whereT}>{fr ? "Où allez-vous ?" : "Where to?"}</Text>
            <TouchableOpacity style={s.later} onPress={() => goRide({ later: "1" })} activeOpacity={0.8}>
              <Clock size={13} color={Colors.t1} /><Text style={s.laterT}>{fr ? "Plus tard" : "Later"}</Text>
            </TouchableOpacity>
          </TouchableOpacity>

          {recent.map((r) => (
            <TouchableOpacity key={r.address} style={s.place} onPress={() => goRide({ to: r.address, ...(r.region ? { region: r.region } : {}) })} activeOpacity={0.8}>
              <View style={s.placeIc}><Clock size={15} color={Colors.t1} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.placeT} numberOfLines={1}>{shortAddr(r.address)}</Text>
                <Text style={s.placeS} numberOfLines={1}>{r.address}</Text>
              </View>
              <ChevronRight size={16} color={Colors.t3} />
            </TouchableOpacity>
          ))}

          <View style={s.tiles}>
            <Tile art={<HouseArt size={40} />} label={fr ? "Porte-à-porte" : "Door-to-door"} onPress={() => goRide()} />
            <Tile art={<LotArt size={40} />} label={fr ? "Place au stationnement" : "Seat at a lot"} tag={fr ? "Économique" : "Economical"} onPress={() => router.push("/(passenger)/lot" as any)} />
            <Tile art={<ParcelArt size={40} />} label={fr ? "Colis" : "Parcel"} onPress={parcel} />
            <Tile art={<CalendarArt size={40} />} label={fr ? "Réserver" : "Reserve"} onPress={() => goRide({ later: "1" })} />
          </View>

          {/* Next booking · live departures · usual times + invite (2026-12-20) */}
          <View onLayout={(e) => { feedY.current = e.nativeEvent.layout.y; }}>
            <HomeFeed zoneId={picked} />
          </View>
        </ScrollView>
      </View>

      <PassengerBottomNav />
      <RateTripSheet />
    </SafeAreaView>
  );
}

function Tile({ art, label, tag, onPress }: { art: React.ReactNode; label: string; tag?: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={s.tile} onPress={onPress} activeOpacity={0.85}>
      {art}
      <Text style={s.tileT} numberOfLines={2}>{label}</Text>
      {/* "Économique" under the lot seat (Thomas, 2026-12-20), hunter green */}
      {!!tag && <Text style={[s.tileTag, { color: Colors.bg === "#15171C" ? "#7FB77E" : "#355E3B" }]} numberOfLines={1}>{tag}</Text>}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  mapBox: { height: "34%", minHeight: 180, backgroundColor: "#E9EEF2" },
  mapTop: { position: "absolute", top: 10, left: 12, right: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  round: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  sheet: { flex: 1, marginTop: -18, backgroundColor: Colors.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: "hidden" },
  grab: { width: 38, height: 4, borderRadius: 3, backgroundColor: Colors.border, alignSelf: "center", marginBottom: 10 },
  hello: { color: Colors.t1, fontSize: 20, fontWeight: "900", marginBottom: 12 },
  where: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.surface, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13 },
  whereT: { flex: 1, color: Colors.t1, fontSize: 16, fontWeight: "800" },
  later: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: Colors.card, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  laterT: { color: Colors.t1, fontSize: 12, fontWeight: "800" },
  place: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.border },
  placeIc: { width: 32, height: 32, borderRadius: 16, backgroundColor: Colors.surface, alignItems: "center", justifyContent: "center" },
  placeT: { color: Colors.t1, fontSize: 14, fontWeight: "800" },
  placeS: { color: Colors.t3, fontSize: 11.5, marginTop: 1 },
  tiles: { flexDirection: "row", gap: 8, marginTop: 16 },
  tile: { flex: 1, alignItems: "center", backgroundColor: Colors.surface, borderRadius: 14, paddingTop: 10, paddingBottom: 9, paddingHorizontal: 3, minHeight: 92 },
  tileTag: { color: "#355E3B", fontSize: 10, fontWeight: "900", marginTop: 2 },
  tileT: { color: Colors.t1, fontSize: 11, fontWeight: "800", textAlign: "center", marginTop: 5, lineHeight: 14 },
});
