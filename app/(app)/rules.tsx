// LOADQ Règlement — the governance & conduct rules (2026-11-28). The same text the tablet and
// admin.loadq.ca show; read-only here. Thomas edits it on admin.loadq.ca/rules, and every save is
// a new version, so this screen always shows the latest. Rendered with lib/rulesMd.ts (same
// parser as the website — change one, change both).
import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { supabase } from "../../services/supabase";
import { Colors } from "../../constants/colors";
import { useStrings } from "../../hooks/useStrings";
import { parse, type Block, type Span } from "../../lib/rulesMd";

const ORANGE = "#FF8A1A";

function Spans({ s, base }: { s: Span[]; base?: object }) {
  return (
    <Text style={base}>
      {s.map((x, i) => (
        <Text key={i} style={x.b ? { fontWeight: "800" } : x.i ? { fontStyle: "italic", color: Colors.t2 } : undefined}>{x.t}</Text>
      ))}
    </Text>
  );
}

function BlockView({ b }: { b: Block }) {
  if (b.k === "h") {
    const size = b.level === 1 ? 21 : b.level === 2 ? 17.5 : 15.5;
    return (
      <View style={{ marginTop: b.level === 1 ? 0 : 22, marginBottom: 8, paddingBottom: b.level === 2 ? 5 : 0,
        borderBottomWidth: b.level === 2 ? 2 : 0, borderBottomColor: ORANGE }}>
        <Spans s={b.text} base={{ fontSize: size, fontWeight: "800", color: Colors.t1 }} />
      </View>
    );
  }
  if (b.k === "p") return <Spans s={b.text} base={s.p} />;
  if (b.k === "ul" || b.k === "ol") {
    return (
      <View style={{ marginVertical: 6 }}>
        {b.items.map((it, j) => (
          <View key={j} style={{ flexDirection: "row", gap: 8, marginVertical: 3 }}>
            {it.check !== null && it.check !== undefined
              ? <View style={[s.box, it.check && { backgroundColor: Colors.green, borderColor: Colors.green }]} />
              : <Text style={s.bullet}>{b.k === "ol" ? `${j + 1}.` : "•"}</Text>}
            <View style={{ flex: 1 }}><Spans s={it.text} base={s.li} /></View>
          </View>
        ))}
      </View>
    );
  }
  if (b.k !== "table") return null;
  // Tables scroll sideways on a phone rather than squeezing every column.
  const cols = b.head.length;
  const w = cols >= 4 ? 170 : 210;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator style={{ marginVertical: 10 }}>
      <View style={{ borderWidth: 1, borderColor: Colors.border, borderRadius: 8, overflow: "hidden" }}>
        <View style={{ flexDirection: "row", backgroundColor: Colors.cardAlt }}>
          {b.head.map((c, j) => <View key={j} style={[s.cell, { width: w }]}><Spans s={c} base={[s.cellTxt, { fontWeight: "800" }]} /></View>)}
        </View>
        {b.rows.map((r, j) => (
          <View key={j} style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: Colors.border }}>
            {r.map((c, k) => <View key={k} style={[s.cell, { width: w }]}><Spans s={c} base={s.cellTxt} /></View>)}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

export default function RulesScreen() {
  const router = useRouter();
  const { lang } = useStrings();
  const fr = lang === "fr";
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [meta, setMeta] = useState<{ version: number; edited_at: string | null } | null>(null);
  const [err, setErr] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("loadq_rules_get");
    if (error || !data?.ok) { setErr(true); return; }
    setErr(false);
    setBlocks(parse(data.body ?? ""));
    setMeta({ version: data.version, edited_at: data.edited_at });
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.bg }} edges={["bottom"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}><ArrowLeft size={22} color={Colors.t1} /></TouchableOpacity>
        <Text style={s.title}>{fr ? "Règlement" : "Rules"}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        {err && <Text style={{ color: Colors.red }}>{fr ? "Impossible de charger le règlement." : "Could not load the rules."}</Text>}
        {!blocks && !err && <ActivityIndicator style={{ marginTop: 30 }} />}
        {meta && (
          <Text style={{ fontSize: 12, color: Colors.t3, marginBottom: 12 }}>
            {fr ? "Version" : "Version"} {meta.version}
            {meta.edited_at ? ` · ${new Date(meta.edited_at).toLocaleDateString(fr ? "fr-CA" : "en-CA", { year: "numeric", month: "long", day: "numeric" })}` : ""}
          </Text>
        )}
        {blocks && (
          <View style={s.card}>{blocks.map((b, i) => <BlockView key={i} b={b} />)}</View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header:  { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  title:   { fontSize: 19, fontWeight: "800", color: Colors.t1 },
  card:    { backgroundColor: Colors.card, borderRadius: 14, padding: 16, borderWidth: 0.5, borderColor: Colors.border },
  p:       { fontSize: 15, lineHeight: 22, color: Colors.t1, marginVertical: 5 },
  li:      { fontSize: 15, lineHeight: 22, color: Colors.t1 },
  bullet:  { fontSize: 15, lineHeight: 22, color: ORANGE, fontWeight: "800", minWidth: 16 },
  box:     { width: 15, height: 15, borderRadius: 4, borderWidth: 2, borderColor: Colors.t3, marginTop: 3 },
  cell:    { padding: 8 },
  cellTxt: { fontSize: 13.5, lineHeight: 19, color: Colors.t1 },
});
