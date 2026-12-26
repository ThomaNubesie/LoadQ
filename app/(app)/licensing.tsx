// Permis et lois · Licensing (2026-12-26, Thomas, mockup B "onglets" + highlighted passages). Official documents on
// LOADQ's status, one tab each: Ville (the City of Ottawa's 21 Dec 2026 email, laid out as an email), Ontario and
// Québec (the carpooling texts). Quoted exactly as written. Content lives in public.loadq_licensing_docs (LoadQ
// migrations 20261226080000…), so it changes without an app update. Never put law text here from memory.
//
// Language: each tab shows body_fr or body_en by the app language. If that language has no official text yet, the
// other official version is shown with a note (never a home-made translation of a law). A translation (the City's
// email in French) is flagged fr_is_translation / en_is_translation and the driver can switch to the original.
//
// Markup in body_fr / body_en (only these): a line "## …" = heading; "[[h]]" … "[[/h]]" = orange block (key passage);
// "[[c]]" … "[[/c]]" = blue block (conditions); inline ==orange== and ++blue++. The first block of each kind carries
// the tag text (tag_hl_*, tag_cd_*). Old builds read the plain `body` column, which stays unmarked.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Linking, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, ExternalLink, Languages } from "lucide-react-native";
import { supabase } from "../../services/supabase";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";

type Doc = {
  key: string; sort: number; tab_fr: string; tab_en: string;
  heading_fr: string | null; heading_en: string | null; note_fr: string | null; note_en: string | null;
  from_name: string | null; from_title: string | null; sent_at: string | null; subject: string | null;
  body: string | null; body_fr: string | null; body_en: string | null;
  fr_is_translation: boolean | null; en_is_translation: boolean | null;
  legend_hl_fr: string | null; legend_hl_en: string | null; legend_cd_fr: string | null; legend_cd_en: string | null;
  tag_hl_fr: string | null; tag_hl_en: string | null; tag_cd_fr: string | null; tag_cd_en: string | null;
  url: string | null; url_fr: string | null; url_en: string | null; url_label_fr: string | null; url_label_en: string | null;
};

const HL_BG = "rgba(255,138,26,.28)";
const ORANGE = "#FF8A1A";

// inline ==orange== / ++blue++
function Inline({ s, style }: { s: string; style: any }) {
  const parts = s.split(/(==[^=]+==|\+\+[^+]+\+\+)/g).filter(Boolean);
  return (
    <Text style={style} selectable>
      {parts.map((p, i) =>
        p.startsWith("==") && p.endsWith("==") ? <Text key={i} style={{ backgroundColor: HL_BG }}>{p.slice(2, -2)}</Text>
        : p.startsWith("++") && p.endsWith("++") ? <Text key={i} style={{ backgroundColor: "rgba(59,130,246,.16)", textDecorationLine: "underline", textDecorationColor: Colors.blue }}>{p.slice(2, -2)}</Text>
        : <Text key={i}>{p}</Text>)}
    </Text>);
}

function Marked({ text, tagHl, tagCd, base }: { text: string; tagHl?: string | null; tagCd?: string | null; base: any }) {
  const out: ReactNode[] = [];
  let block: "h" | "c" | null = null;
  let buf: ReactNode[] = [];
  const seen = { h: false, c: false };
  const lines = text.split("\n");
  lines.forEach((raw, i) => {
    const l = raw.trimEnd();
    if (l === "[[h]]" || l === "[[c]]") { block = l === "[[h]]" ? "h" : "c"; buf = []; return; }
    if ((l === "[[/h]]" || l === "[[/c]]") && block) {
      const k = block; const tag = k === "h" ? tagHl : tagCd; const first = !seen[k]; seen[k] = true;
      out.push(
        <View key={`b${i}`} style={k === "h" ? s.hlBlock : s.cdBlock}>
          {first && !!tag && (
            <View style={[s.tag, { backgroundColor: k === "h" ? ORANGE : Colors.blue }]}>
              <Text style={[s.tagT, { color: k === "h" ? "#20140A" : "#FFFFFF" }]}>{tag}</Text>
            </View>)}
          {buf}
        </View>);
      block = null; buf = []; return;
    }
    let el: ReactNode;
    if (!l) el = <View key={i} style={{ height: 8 }} />;
    else if (l.startsWith("## ")) el = <Text key={i} style={[base, s.mdH]}>{l.slice(3)}</Text>;
    else el = <View key={i} style={{ marginBottom: 6 }}><Inline s={l} style={base} /></View>;
    if (block) buf.push(el); else out.push(el);
  });
  if (buf.length) out.push(...buf);   // unclosed block: show the text plainly
  return <View>{out}</View>;
}

export default function LicensingScreen() {
  const router = useRouter();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const [original, setOriginal] = useState(false);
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
  const pick = (f: string | null | undefined, e: string | null | undefined) => (fr ? f : e) || null;
  const heading = cur ? pick(cur.heading_fr, cur.heading_en) : null;
  const note = cur ? pick(cur.note_fr, cur.note_en) : null;
  const linkLabel = cur ? (pick(cur.url_label_fr, cur.url_label_en) || (fr ? "Ouvrir la source officielle" : "Open the official source")) : "";
  const sent = cur?.sent_at
    ? new Date(cur.sent_at).toLocaleString(fr ? "fr-CA" : "en-CA",
        { timeZone: "America/Toronto", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;
  const isEmail = !!cur?.from_name;
  const link = cur ? (pick(cur.url_fr, cur.url_en) || cur.url) : null;   // the file in the driver's language, if any

  // which text to show: own language, else the other official version (with a note), else the old plain body
  const own = cur ? (fr ? cur.body_fr : cur.body_en) : null;
  const other = cur ? (fr ? cur.body_en : cur.body_fr) : null;
  const ownIsTranslation = !!cur && !!(fr ? cur.fr_is_translation : cur.en_is_translation);
  const showOriginal = original && ownIsTranslation && !!other;
  const text = showOriginal ? other : (own ?? other ?? cur?.body ?? null);
  const fallback = !own && !!other;
  const tagHl = cur ? pick(cur.tag_hl_fr, cur.tag_hl_en) : null;
  const tagCd = cur ? pick(cur.tag_cd_fr, cur.tag_cd_en) : null;
  const hasHl = !!text && (text.includes("[[h]]") || text.includes("=="));
  const hasCd = !!text && (text.includes("[[c]]") || text.includes("++"));
  const legendHl = cur ? pick(cur.legend_hl_fr, cur.legend_hl_en) : null;
  const legendCd = cur ? pick(cur.legend_cd_fr, cur.legend_cd_en) : null;

  const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
    <View style={s.row}>
      <Text style={s.rowK}>{k}</Text>
      <Text style={[s.rowV, strong && { fontWeight: "700" }]} selectable>{v}</Text>
    </View>);

  const LangNote = () => (
    <>
      {ownIsTranslation && !!other && (
        <View style={s.transBar}>
          <Text style={s.transT}>
            {showOriginal
              ? (fr ? "Original en anglais." : "Original in French.")
              : (fr ? "Traduction non officielle. L’original est en anglais." : "Unofficial translation. The original is in French.")}
          </Text>
          <TouchableOpacity onPress={() => setOriginal((o) => !o)} hitSlop={8} style={s.transBtn} activeOpacity={0.8}>
            <Languages size={15} color={Colors.accent} />
            <Text style={s.transBtnT}>{showOriginal ? (fr ? "Voir la traduction" : "See the translation") : (fr ? "Voir l’original" : "See the original")}</Text>
          </TouchableOpacity>
        </View>)}
      {fallback && (
        <Text style={s.fallback}>
          {fr ? "Version française officielle à venir. Texte officiel anglais ci-dessous." : "Official English version coming. Official French text below."}
        </Text>)}
    </>);

  const Legend = () => (hasHl || hasCd) ? (
    <View style={s.legend}>
      {hasHl && !!legendHl && <View style={s.legendItem}><View style={[s.swatch, { backgroundColor: HL_BG }]} /><Text style={s.legendT}>{legendHl}</Text></View>}
      {hasCd && !!legendCd && <View style={s.legendItem}><View style={[s.swatch, { borderWidth: 1.5, borderColor: Colors.blue }]} /><Text style={s.legendT}>{legendCd}</Text></View>}
    </View>) : null;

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
              <TouchableOpacity key={d.key} style={[s.tab, on && s.tabOn]} onPress={() => { setTab(d.key); setOriginal(false); }} activeOpacity={0.85}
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

          {cur && <Legend />}

          {cur && isEmail && (
            <View style={[s.card, { padding: 0, overflow: "hidden" }]}>
              <View style={s.mailHead}>
                <Row k={fr ? "De" : "From"} v={cur.from_name!} strong />
                {!!cur.from_title && <Row k={fr ? "Titre" : "Title"} v={cur.from_title} />}
                {!!sent && <Row k="Date" v={sent} />}
                {!!cur.subject && <Row k={fr ? "Objet" : "Subject"} v={cur.subject} />}
              </View>
              <View style={{ padding: 16 }}>
                <LangNote />
                {!!text && <Marked text={text} tagHl={tagHl} tagCd={tagCd} base={s.mailBody} />}
              </View>
            </View>)}

          {cur && isEmail && !!note && <View style={s.callout}><Text style={s.calloutT}>{note}</Text></View>}

          {cur && !isEmail && (
            <View style={s.card}>
              {!!heading && <Text style={s.h2}>{heading}</Text>}
              {!!note && <Text style={s.note}>{note}</Text>}
              <View style={{ marginTop: 12 }}>
                <LangNote />
                {text
                  ? <Marked text={text} tagHl={tagHl} tagCd={tagCd} base={s.lawBody} />
                  : <View style={s.pendingBox}><Text style={s.pendingT}>{fr ? "Texte officiel à venir." : "Official text coming."}</Text></View>}
              </View>
            </View>)}

          {!!link && (
            <TouchableOpacity style={s.btn} onPress={() => Linking.openURL(link)} activeOpacity={0.85}>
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
  legend:   { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch:   { width: 14, height: 14, borderRadius: 4 },
  legendT:  { fontSize: 12, color: Colors.t2 },
  card:     { backgroundColor: Colors.card, borderRadius: 14, padding: 16, borderWidth: 0.5, borderColor: Colors.border },
  mailHead: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.border, gap: 6 },
  row:      { flexDirection: "row", gap: 10 },
  rowK:     { width: 52, fontSize: 13, lineHeight: 18, color: Colors.t2 },
  rowV:     { flex: 1, fontSize: 13, lineHeight: 18, color: Colors.t1 },
  mailBody: { fontSize: 15, lineHeight: 23, color: Colors.t1 },
  h2:       { fontSize: 16, lineHeight: 21, fontWeight: "800", color: Colors.t1 },
  note:     { fontSize: 12.5, lineHeight: 17, color: Colors.t2, marginTop: 6 },
  lawBody:  { fontSize: 14, lineHeight: 21, color: Colors.t1 },
  mdH:      { fontWeight: "800", marginTop: 10, marginBottom: 6 },
  hlBlock:  { backgroundColor: HL_BG, borderRadius: 8, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2, marginHorizontal: -10, marginBottom: 8 },
  cdBlock:  { borderWidth: 1.5, borderColor: Colors.blue, borderRadius: 8, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2, marginHorizontal: -10, marginBottom: 8 },
  tag:      { alignSelf: "flex-start", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, marginBottom: 6 },
  tagT:     { fontSize: 11, fontWeight: "800", letterSpacing: 0.4 },
  transBar: { backgroundColor: Colors.cardAlt, borderRadius: 10, padding: 10, marginBottom: 12, gap: 6 },
  transT:   { fontSize: 12.5, lineHeight: 17, color: Colors.t2 },
  transBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 32 },
  transBtnT:{ fontSize: 13.5, fontWeight: "800", color: Colors.accent },
  fallback: { fontSize: 12.5, lineHeight: 17, color: Colors.t2, fontStyle: "italic", marginBottom: 10 },
  callout:  { borderWidth: 1.5, borderColor: Colors.blue, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  calloutT: { fontSize: 13.5, lineHeight: 19, color: Colors.t1 },
  pendingBox: { borderWidth: 1.5, borderStyle: "dashed", borderColor: Colors.t3, borderRadius: 10, padding: 14 },
  pendingT: { fontSize: 14, color: Colors.t2 },
  btn:      { minHeight: 50, borderRadius: 12, backgroundColor: Colors.accent, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14 },
  btnT:     { fontSize: 15, fontWeight: "800", color: Colors.accentText, flexShrink: 1, textAlign: "center" },
});
