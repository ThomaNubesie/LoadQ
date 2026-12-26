// Permis et lois · Licensing (2026-12-26, Thomas, mockup B "onglets"). Official documents on LOADQ's status, one tab
// each: Ville (the City of Ottawa's 21 Dec 2026 email, laid out as an email), Ontario and Québec (the carpooling texts).
// Everything is quoted exactly as written. Content lives in public.loadq_licensing_docs (LoadQ migration
// 20261226080000), so it changes without an app update; a row with no body is "not yet verified" and shows
// « Texte officiel à venir ». Never put law text here from memory.
import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Linking, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, ExternalLink } from "lucide-react-native";
import { supabase } from "../../services/supabase";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";

type Doc = {
  key: string; sort: number; tab_fr: string; tab_en: string;
  heading_fr: string | null; heading_en: string | null; note_fr: string | null; note_en: string | null;
  from_name: string | null; from_title: string | null; sent_at: string | null; subject: string | null;
  body: string | null; url: string | null; url_label_fr: string | null; url_label_en: string | null;
};

export default function LicensingScreen() {
  const router = useRouter();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [boxH, setBoxH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const [scrollY, setScrollY] = useState(0);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("loadq_licensing_docs").select("*").order("sort");
    if (error || !data) { setErr(true); return; }
    setErr(false);
    setDocs(data as Doc[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const cur = docs?.find((d) => d.key === tab) ?? docs?.[0] ?? null;
  const heading = cur ? (fr ? cur.heading_fr : cur.heading_en) : null;
  const note = cur ? (fr ? cur.note_fr : cur.note_en) : null;
  const linkLabel = cur ? ((fr ? cur.url_label_fr : cur.url_label_en) || (fr ? "Ouvrir la source officielle" : "Open the official source")) : "";
  const sent = cur?.sent_at
    ? new Date(cur.sent_at).toLocaleString(fr ? "fr-CA" : "en-CA",
        { timeZone: "America/Toronto", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;
  const isEmail = !!cur?.from_name;

  const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
    <View style={s.row}>
      <Text style={s.rowK}>{k}</Text>
      <Text style={[s.rowV, strong && { fontWeight: "700" }]} selectable>{v}</Text>
    </View>);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.bg }} edges={["bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={12} accessibilityLabel={fr ? "Retour" : "Back"}>
          <ArrowLeft size={22} color={Colors.t1} />
        </TouchableOpacity>
        <Text style={s.title}>
          {fr ? "Permis et lois" : "Licensing"}<Text style={{ color: Colors.t2, fontWeight: "600" }}>{fr ? " · Licensing" : " · Permis et lois"}</Text>
        </Text>
      </View>

      {docs && docs.length > 0 && (
        <View style={s.tabs} accessibilityRole="tablist">
          {docs.map((d) => {
            const on = d.key === cur?.key;
            return (
              <TouchableOpacity key={d.key} style={[s.tab, on && s.tabOn]} onPress={() => setTab(d.key)} activeOpacity={0.85}
                accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <Text style={[s.tabT, on && s.tabTOn]}>{fr ? d.tab_fr : d.tab_en}</Text>
              </TouchableOpacity>);
          })}
        </View>)}

      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 12 }}
          showsVerticalScrollIndicator={false} scrollEventThrottle={16}
          onLayout={(e) => setBoxH(e.nativeEvent.layout.height)}
          onContentSizeChange={(_w, h) => setContentH(h)}
          onScroll={(e) => setScrollY(e.nativeEvent.contentOffset.y)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
          {err && <Text style={{ color: Colors.red, fontSize: 15 }}>{fr ? "Impossible de charger. Tirer pour réessayer." : "Could not load. Pull to retry."}</Text>}
          {!docs && !err && <ActivityIndicator style={{ marginTop: 30 }} />}

          {cur && isEmail && (
            <View style={[s.card, { padding: 0, overflow: "hidden" }]}>
              <View style={s.mailHead}>
                <Row k={fr ? "De" : "From"} v={cur.from_name!} strong />
                {!!cur.from_title && <Row k={fr ? "Titre" : "Title"} v={cur.from_title} />}
                {!!sent && <Row k="Date" v={sent} />}
                {!!cur.subject && <Row k={fr ? "Objet" : "Subject"} v={cur.subject} />}
              </View>
              <Text style={s.mailBody} selectable>{cur.body}</Text>
            </View>)}

          {cur && !isEmail && (
            <View style={s.card}>
              {!!heading && <Text style={s.h2}>{heading}</Text>}
              {!!note && <Text style={s.note}>{note}</Text>}
              {cur.body
                ? <Text style={s.lawBody} selectable>{cur.body}</Text>
                : <View style={s.pendingBox}><Text style={s.pendingT}>{fr ? "Texte officiel à venir." : "Official text coming."}</Text></View>}
            </View>)}

          {!!cur?.url && (
            <TouchableOpacity style={s.btn} onPress={() => Linking.openURL(cur.url!)} activeOpacity={0.85}>
              <ExternalLink size={17} color={Colors.accentText} />
              <Text style={s.btnT}>{linkLabel}</Text>
            </TouchableOpacity>)}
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
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header:   { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  title:    { fontSize: 19, fontWeight: "800", color: Colors.t1, flexShrink: 1 },
  tabs:     { flexDirection: "row", gap: 4, marginHorizontal: 16, marginBottom: 14, padding: 4, borderRadius: 12, backgroundColor: Colors.cardAlt },
  tab:      { flex: 1, minHeight: 44, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  tabOn:    { backgroundColor: Colors.card, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  tabT:     { fontSize: 14, fontWeight: "600", color: Colors.t2 },
  tabTOn:   { fontWeight: "800", color: Colors.t1 },
  card:     { backgroundColor: Colors.card, borderRadius: 14, padding: 16, borderWidth: 0.5, borderColor: Colors.border },
  mailHead: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.border, gap: 6 },
  row:      { flexDirection: "row", gap: 10 },
  rowK:     { width: 52, fontSize: 13, lineHeight: 18, color: Colors.t2 },
  rowV:     { flex: 1, fontSize: 13, lineHeight: 18, color: Colors.t1 },
  mailBody: { padding: 16, fontSize: 15, lineHeight: 23, color: Colors.t1 },
  h2:       { fontSize: 16, lineHeight: 21, fontWeight: "800", color: Colors.t1 },
  note:     { fontSize: 12.5, color: Colors.t2, marginTop: 6 },
  lawBody:  { fontSize: 15, lineHeight: 23, color: Colors.t1, marginTop: 10 },
  pendingBox: { marginTop: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: Colors.t3, borderRadius: 10, padding: 14 },
  pendingT: { fontSize: 14, color: Colors.t2 },
  btn:      { minHeight: 50, borderRadius: 12, backgroundColor: Colors.accent, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14 },
  btnT:     { fontSize: 15, fontWeight: "800", color: Colors.accentText, flexShrink: 1, textAlign: "center" },
});
