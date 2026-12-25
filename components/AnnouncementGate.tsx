// The announcement window (2026-12-25): shown over whatever screen is open — never a navigation, so no start-up
// redirect can cover it. Opens when the app starts or returns to the foreground with an unread announcement, when the
// notification is tapped, and from the Alerts list. « Plus tard » hides it until the next time the app opens;
// « Marquer comme lu » marks it read (counters drop).
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, View, Text, Image, ScrollView, TouchableOpacity, StyleSheet, Linking, AppState, useWindowDimensions } from "react-native";
import { Navigation } from "lucide-react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";
import { getCurrentLang } from "../hooks/useStrings";
import { Announcement, fetchMine, fetchOne, markRead, onOpenAnnouncement } from "../services/announce";

const ORANGE = "#FF8A1A";

export default function AnnouncementGate() {
  const [item, setItem] = useState<Announcement | null>(null);
  const later = useRef<Set<string>>(new Set());   // « Plus tard » this session
  // visible scroll bar (Thomas, 2026-12-25: "if it is scrollable … always put a scrollable bar")
  const [boxH, setBoxH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const [scrollY, setScrollY] = useState(0);
  const { width, height } = useWindowDimensions();
  const fr = getCurrentLang() === "fr";

  const check = useCallback(async (force: boolean) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const r = await fetchMine().catch(() => null);
    const it = r?.item ?? null;
    if (it && (force || !later.current.has(it.alert_id))) setItem(it);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => check(false), 1800);   // after the start-up redirect has settled
    const sub = AppState.addEventListener("change", (st) => { if (st === "active") { later.current.clear(); check(false); } });
    const off = onOpenAnnouncement((id) => { if (id) fetchOne(id).then((it) => { if (it) setItem(it); }).catch(() => {}); else check(true); });
    return () => { clearTimeout(t); sub.remove(); off(); };
  }, [check]);

  if (!item) return null;
  const title = (fr ? item.title_fr : item.title_en) || item.title_fr || "";
  const body = (fr ? item.body_fr : item.body_en) || item.body_fr || "";
  const linkLabel = (fr ? item.link_fr : item.link_en) || (fr ? "Ouvrir" : "Open");
  const imgW = Math.min(width - 64, 460);
  const close = () => { later.current.add(item.alert_id); setItem(null); };
  const read = async () => { const id = item.alert_id; setItem(null); await markRead(id).catch(() => {}); };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={s.back}>
        <View style={[s.card, { maxHeight: height * 0.9 }]}>
          <ScrollView contentContainerStyle={{ padding: 16, alignItems: "center" }}
            showsVerticalScrollIndicator={false} scrollEventThrottle={16}
            onLayout={(e) => setBoxH(e.nativeEvent.layout.height)}
            onContentSizeChange={(_w, h) => setContentH(h)}
            onScroll={(e) => setScrollY(e.nativeEvent.contentOffset.y)}>
            {!!item.image && <Image source={{ uri: item.image }} style={{ width: imgW, height: imgW * 1.25, borderRadius: 14 }} resizeMode="cover" />}
            <View style={{ width: imgW, marginTop: 14 }}>
              {!!title && <Text style={s.title}>{title}</Text>}
              {!!body && <Text style={s.body}>{body}</Text>}
              {!!item.link && (
                <TouchableOpacity style={s.btn} onPress={() => Linking.openURL(item.link!)} activeOpacity={0.85}>
                  <Navigation size={17} color="#fff" /><Text style={s.btnT}>{linkLabel}</Text>
                </TouchableOpacity>)}
              {item.read_at ? (
                // already read (opened again from Alerts): just close
                <TouchableOpacity style={[s.ghost, { marginTop: 10 }]} onPress={() => setItem(null)} activeOpacity={0.85}>
                  <Text style={s.ghostT}>{fr ? "Fermer" : "Close"}</Text>
                </TouchableOpacity>
              ) : (
              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <TouchableOpacity style={[s.ghost, { flex: 1 }]} onPress={close} activeOpacity={0.85}>
                  <Text style={s.ghostT}>{fr ? "Plus tard" : "Later"}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.dark, { flex: 1 }]} onPress={read} activeOpacity={0.85}>
                  <Text style={s.darkT}>{fr ? "Marquer comme lu" : "Mark as read"}</Text>
                </TouchableOpacity>
              </View>)}
            </View>
          </ScrollView>
          {contentH > boxH + 4 && boxH > 0 && (() => {
            const track = boxH - 16;
            const thumb = Math.max(36, track * (boxH / contentH));
            const top = 8 + (track - thumb) * Math.min(1, Math.max(0, scrollY / (contentH - boxH)));
            return (
              <View pointerEvents="none" style={{ position: "absolute", right: 4, top: 8, bottom: 8, width: 5, borderRadius: 3, backgroundColor: "rgba(127,127,127,.18)" }}>
                <View style={{ position: "absolute", left: 0, right: 0, top: top - 8, height: thumb, borderRadius: 3, backgroundColor: "rgba(127,127,127,.65)" }} />
              </View>);
          })()}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  back: { flex: 1, backgroundColor: "rgba(0,0,0,.55)", alignItems: "center", justifyContent: "center", padding: 16 },
  card: { backgroundColor: Colors.bg, borderRadius: 20, width: "100%", maxWidth: 520, overflow: "hidden" },
  title: { color: Colors.t1, fontWeight: "900", fontSize: 20, marginBottom: 6 },
  body: { color: Colors.t1, fontSize: 15, lineHeight: 21 },
  btn: { marginTop: 16, backgroundColor: ORANGE, borderRadius: 14, paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  btnT: { color: "#fff", fontWeight: "900", fontSize: 15.5 },
  ghost: { borderRadius: 14, paddingVertical: 13, alignItems: "center", borderWidth: 1, borderColor: Colors.border },
  ghostT: { color: Colors.t1, fontWeight: "800", fontSize: 14.5 },
  dark: { borderRadius: 14, paddingVertical: 13, alignItems: "center", backgroundColor: Colors.t1 },
  darkT: { color: Colors.bg, fontWeight: "900", fontSize: 14.5 },
});
