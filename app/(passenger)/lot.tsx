// "Seat at a lot", Uber-style step 1 (Thomas, 2026-12-20; mockup ~/Downloads/loadq-client-lot-uber-style.html):
// the LoadQ lots on a map and in a list, nearest first, each saying where its cars go and whether a car is loading
// right now. Tapping a lot opens the car list (board.tsx) for that lot, which keeps all the booking logic.
import { useEffect, useMemo, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import MapView, { Marker, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from "react-native-maps";
import { ArrowLeft, ChevronRight, Clock } from "lucide-react-native";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { useZones } from "../../hooks/useZones";
import { tryGetUserLocation } from "../../utils/gpsTimeout";
import { PassengerBoardAPI, CityZone } from "../../services/passengerBoard";
import { getDestinationsFrom, getRegionName } from "../../constants/pricing";
import { LotArt } from "../../components/LoadQArt";

const ORANGE = "#FF8A1A";
function km(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const R = 6371, dLat = (b.latitude - a.latitude) * Math.PI / 180, dLng = (b.longitude - a.longitude) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * Math.PI / 180) * Math.cos(b.latitude * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export default function LotPicker() {
  const router = useRouter();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const { zones } = useZones();
  const [me, setMe] = useState<{ latitude: number; longitude: number } | null>(null);
  const [live, setLive] = useState<Record<string, CityZone>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => { tryGetUserLocation(4000).then((l) => { if (l) setMe({ latitude: l.coords.latitude, longitude: l.coords.longitude }); }); }, []);
  // Live state (cars in line, loading now) per city.
  const regions = useMemo(() => Array.from(new Set(zones.map((z) => z.region))), [zones]);
  useEffect(() => {
    if (!regions.length) return;
    let alive = true;
    Promise.all(regions.map((r) => PassengerBoardAPI.cityZones(r))).then((all) => {
      if (!alive) return;
      const m: Record<string, CityZone> = {};
      all.flat().forEach((z) => { m[z.id] = z; });
      setLive(m); setLoading(false);
    });
    return () => { alive = false; };
  }, [regions.join(",")]);

  const lots = useMemo(() => {
    const list = zones.map((z) => ({ ...z, live: live[z.id], dist: me ? km(me, z) : null }));
    // Nearest first when we know where the rider is; otherwise lots with a car loading, then busiest.
    return list.sort((a, b) => a.dist != null && b.dist != null ? a.dist - b.dist
      : (Number(!!b.live?.has_loading) - Number(!!a.live?.has_loading)) || ((b.live?.car_count ?? 0) - (a.live?.car_count ?? 0)));
  }, [zones, live, me]);

  const center = me ?? (lots[0] ? { latitude: lots[0].latitude, longitude: lots[0].longitude } : null);
  const open = (id: string) => router.push({ pathname: "/(passenger)/board" as any, params: { zoneId: id } });

  return (
    <SafeAreaView style={s.screen} edges={["left", "right", "bottom"]}>
      <View style={s.mapBox}>
        {center && (
          <MapView style={StyleSheet.absoluteFill} provider={Platform.OS === "android" ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
            key={`${center.latitude.toFixed(3)},${center.longitude.toFixed(3)}`}
            initialRegion={{ ...center, latitudeDelta: me ? 0.12 : 0.3, longitudeDelta: me ? 0.12 : 0.3 }}
            showsUserLocation showsMyLocationButton={false} toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}>
            {lots.map((z) => (
              <Marker key={z.id} coordinate={{ latitude: z.latitude, longitude: z.longitude }} title={z.name}
                description={z.live?.has_loading ? (fr ? "Voiture en chargement" : "Car loading now") : undefined}
                pinColor={z.live?.has_loading ? "green" : ORANGE} onCalloutPress={() => open(z.id)} />
            ))}
          </MapView>
        )}
        <TouchableOpacity style={s.back} onPress={() => router.back()} activeOpacity={0.85} hitSlop={8}><ArrowLeft size={20} color="#15171C" /></TouchableOpacity>
      </View>

      <View style={s.sheet}>
        <View style={s.grab} />
        <Text style={s.h}>{fr ? "Choisissez votre stationnement" : "Choose your lot"}</Text>
        <ScrollView contentContainerStyle={{ paddingBottom: 18 }} showsVerticalScrollIndicator={false}>
          {loading && !lots.length ? <ActivityIndicator color={ORANGE} style={{ marginTop: 20 }} /> : lots.map((z) => {
            const dests = getDestinationsFrom(z.region).slice(0, 3).map((d) => getRegionName(d)).join(", ");
            const cars = z.live?.car_count ?? 0;
            return (
              <TouchableOpacity key={z.id} style={s.row} onPress={() => open(z.id)} activeOpacity={0.85}>
                <LotArt size={38} />
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>{z.name}</Text>
                  {/* Each lot's address (Thomas, 2026-12-20), as stored on the lot. */}
                  {!!(z.live?.address ?? (z as any).address) && <Text style={s.addr} numberOfLines={2}>{z.live?.address ?? (z as any).address}</Text>}
                  <Text style={s.sub} numberOfLines={1}>{getRegionName(z.region)}{dests ? ` · ${fr ? "vers" : "to"} ${dests}` : ""}</Text>
                  {z.live?.has_loading ? (
                    <View style={s.liveRow}><View style={s.dot} /><Text style={s.liveT}>{fr ? "Voiture en chargement" : "Car loading now"}</Text></View>
                  ) : (
                    <Text style={s.sub}>{cars > 0 ? (fr ? `${cars} voiture${cars > 1 ? "s" : ""} en file` : `${cars} car${cars > 1 ? "s" : ""} in line`) : (fr ? "Aucune voiture pour l'instant" : "No car right now")}</Text>
                  )}
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  {z.dist != null && <Text style={s.km}>{z.dist < 10 ? z.dist.toFixed(1) : Math.round(z.dist)} km</Text>}
                  <ChevronRight size={18} color={Colors.t3} />
                </View>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity style={s.times} onPress={() => router.push("/(passenger)/loading-times" as any)} activeOpacity={0.8}>
            <Clock size={15} color={Colors.t2} />
            <Text style={s.timesT}>{fr ? "Quand les voitures partent-elles d'habitude ?" : "When do cars usually leave?"}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  mapBox: { height: "38%", minHeight: 200, backgroundColor: "#E9EEF2" },
  back: { position: "absolute", top: 10, left: 12, width: 38, height: 38, borderRadius: 19, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  sheet: { flex: 1, marginTop: -18, backgroundColor: Colors.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 10 },
  grab: { width: 38, height: 4, borderRadius: 3, backgroundColor: Colors.border, alignSelf: "center", marginBottom: 10 },
  h: { color: Colors.t1, fontSize: 19, fontWeight: "900", marginBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.border },
  name: { color: Colors.t1, fontSize: 14.5, fontWeight: "900" },
  sub: { color: Colors.t3, fontSize: 11.5, marginTop: 2 },
  addr: { color: Colors.t2, fontSize: 12, marginTop: 2, lineHeight: 16 },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.green },
  liveT: { color: Colors.green, fontSize: 11.5, fontWeight: "800" },
  km: { color: Colors.t2, fontSize: 11.5, fontWeight: "800", marginBottom: 2 },
  times: { flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 14 },
  timesT: { color: Colors.t2, fontSize: 12.5, fontWeight: "700" },
});
