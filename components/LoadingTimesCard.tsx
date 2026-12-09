// My Loading — the lot's loading times (Thomas, 2026-12-07: same analysis as the tablet, option C).
// Four numbers, the typical week (morning / afternoon / day) and a band of start hours, coloured from
// light (fast) to dark (slow). Loading = start of loading → departure, last 30 days, every driver at
// the lot (no names). Data: loadq_loading_times. Tap a cell to read it.
import { memo, useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { View, Text, ScrollView, TouchableOpacity } from "react-native";
import { supabase } from "../services/supabase";
import { Colors } from "../constants/colors";

const BINS = [20, 40, 60, 90, 120];
const RAMP = ["#FFF1E3", "#FFD3A6", "#FFAE63", "#F5841C", "#C8620A", "#8A4100"];
const RAMP_L = ["<20", "20–40", "40–60", "60–90", "90–120", "120+"];
const binOf = (m: number) => { let i = 0; while (i < BINS.length && m >= BINS[i]) i++; return i; };
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
const fmt = (m: number | null) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);
type R = { d: string; h: number; m: number; am: boolean; dow: number };
// Option B's bars added to C (2026-12-07): morning blue, afternoon orange.
const AM = "#2F6FE0", PM = "#E8730C";

// memo: My Loading redraws every second while a car loads (its timer); this card must not redo its
// sums and redraw its ~100 cells with it (2026-12-08, app felt slow).
export default memo(function LoadingTimesCard({ zone, fr }: { zone: string | null | undefined; fr: boolean }) {
  const [rows, setRows] = useState<R[] | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  // Fresh each time My Loading comes on screen, and every 10 minutes while it stays there (2026-12-08).
  const load = useCallback(() => {
    if (!zone) return;
    supabase.rpc("loadq_loading_times", { p_zone: zone, p_days: 30 }).then(({ data }) => {
      if (!data?.ok) return;
      setName(data.zone ?? null);
      setRows((data.rows as [string, number, number][]).map(([d, h, m]) => ({ d, h, m, am: h < 12, dow: new Date(d + "T12:00:00").getDay() })));
    });
  }, [zone]);
  useFocusEffect(useCallback(() => { load(); const iv = setInterval(load, 10 * 60_000); return () => clearInterval(iv); }, [load]));

  if (!zone || !rows || rows.length === 0) return null;
  const DAYS = fr ? ["Dim.", "Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam."] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const am = rows.filter((x) => x.am).map((x) => x.m), pm = rows.filter((x) => !x.am).map((x) => x.m);
  const hours: number[] = []; for (let h = Math.min(6, ...rows.map((x) => x.h)); h <= Math.max(21, ...rows.map((x) => x.h)); h++) hours.push(h);
  const hv = hours.map((h) => { const l = rows.filter((x) => x.h === h).map((x) => x.m); return { h, k: l.length, v: avg(l) }; });
  const ranked = hv.filter((o) => o.v != null && o.k >= 2).sort((a, b) => b.v! - a.v!);
  const slow = ranked[0], fast = ranked[ranked.length - 1];
  const n = (k: number) => `${k} ${fr ? "chargement" : "loading"}${k > 1 ? "s" : ""}`;

  const Cell = ({ v, k, label, w, h, text }: { v: number | null; k: number; label: string; w: number; h: number; text?: string }) => (
    <TouchableOpacity activeOpacity={0.8} disabled={v == null} onPress={() => setPick(`${label} · ${fmt(v)} ${fr ? "en moyenne" : "on average"} · ${n(k)}`)}
      style={{ width: w, height: h, borderRadius: 5, alignItems: "center", justifyContent: "center", margin: 1.5,
        backgroundColor: v == null ? Colors.card : RAMP[binOf(v)], borderWidth: v == null ? 1 : 0, borderColor: Colors.border }}>
      {v != null && <Text style={{ fontSize: 11, fontWeight: "800", color: binOf(v) >= 3 ? "#fff" : "#15171C" }}>{text ?? fmt(v)}</Text>}
    </TouchableOpacity>);
  const Tile = ({ k, v, s }: { k: string; v: string; s: string }) => (
    <View style={{ flexBasis: "48%", flexGrow: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: 11, padding: 10 }}>
      <Text style={{ fontSize: 10, fontWeight: "800", color: Colors.t3, letterSpacing: 0.4 }}>{k}</Text>
      <Text style={{ fontSize: 20, fontWeight: "900", color: Colors.t1, marginTop: 2 }}>{v}</Text>
      <Text style={{ fontSize: 11, color: Colors.t2, marginTop: 1 }}>{s}</Text>
    </View>);
  const h3 = { color: Colors.t3, fontSize: 9.5, fontWeight: "800" as const, letterSpacing: 1.1, marginTop: 14, marginBottom: 6 };

  return (
    <View style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 15, padding: 13, marginBottom: 12 }}>
      <Text style={{ color: Colors.t3, fontSize: 9.5, fontWeight: "800", letterSpacing: 1.3, textTransform: "uppercase" }}>
        {fr ? "Temps de chargement au lot" : "Loading time at the lot"}{name ? ` · ${name}` : ""}
      </Text>
      <Text style={{ color: Colors.t2, fontSize: 11.5, marginTop: 3, marginBottom: 10 }}>
        {fr ? "30 derniers jours, tous les chauffeurs. Matin = commencé avant midi." : "Last 30 days, all drivers. Morning = started before noon."}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Tile k={fr ? "MOYENNE" : "AVERAGE"} v={fmt(avg(rows.map((x) => x.m)))} s={n(rows.length)} />
        <Tile k={fr ? "MATIN" : "MORNING"} v={fmt(avg(am))} s={n(am.length)} />
        <Tile k={fr ? "APRÈS-MIDI" : "AFTERNOON"} v={fmt(avg(pm))} s={n(pm.length)} />
        <Tile k={fr ? "HEURE LA PLUS LENTE" : "SLOWEST HOUR"} v={slow ? `${slow.h}h` : "—"}
          s={slow ? `${fmt(slow.v)}${fast && fast !== slow ? ` · ${fr ? "rapide" : "fast"} ${fast.h}h` : ""}` : ""} />
      </View>

      <Text style={h3}>{fr ? "SEMAINE TYPE" : "TYPICAL WEEK"}</Text>
      <View style={{ flexDirection: "row", marginLeft: 44 }}>
        {(fr ? ["Matin", "Ap.-midi", "Jour"] : ["Morning", "Afternoon", "Day"]).map((t) => (
          <Text key={t} style={{ width: 75, textAlign: "center", fontSize: 10.5, color: Colors.t3, fontWeight: "700" }}>{t}</Text>))}
      </View>
      {[1, 2, 3, 4, 5, 6, 0].map((dw) => {
        const l = rows.filter((x) => x.dow === dw);
        const parts: [string, R[]][] = [[fr ? "matin" : "morning", l.filter((x) => x.am)], [fr ? "après-midi" : "afternoon", l.filter((x) => !x.am)], [fr ? "jour" : "day", l]];
        return (
          <View key={dw} style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ width: 44, fontSize: 11.5, color: Colors.t2, fontWeight: "700" }}>{DAYS[dw]}</Text>
            {parts.map(([k, li]) => <Cell key={k} v={avg(li.map((x) => x.m))} k={li.length} label={`${DAYS[dw]} ${k}`} w={72} h={28} />)}
          </View>);
      })}

      <Text style={h3}>{fr ? "HEURE DE DÉBUT · MINUTES" : "START HOUR · MINUTES"}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          <View style={{ flexDirection: "row" }}>{hv.map((o) => <Text key={o.h} style={{ width: 33, textAlign: "center", fontSize: 10, color: Colors.t3, fontWeight: "700" }}>{o.h}h</Text>)}</View>
          <View style={{ flexDirection: "row" }}>{hv.map((o) => <Cell key={o.h} v={o.v} k={o.k} label={`${o.h}h`} w={30} h={40} text={o.v != null ? String(o.v) : undefined} />)}</View>
        </View>
      </ScrollView>
      <View style={{ flexDirection: "row", marginTop: 8, gap: 2 }}>
        {RAMP.map((c, i) => (
          <View key={c} style={{ width: 42, alignItems: "center" }}>
            <View style={{ width: 42, height: 9, borderRadius: 3, backgroundColor: c }} />
            <Text style={{ fontSize: 9, color: Colors.t3, marginTop: 1 }}>{RAMP_L[i]}</Text>
          </View>))}
      </View>
      {(() => {
        // ── by day: morning / afternoon bars ──
        const ds = [...new Set(rows.map((x) => x.d))].sort();
        const per = ds.map((d) => {
          const l = rows.filter((x) => x.d === d);
          const a = l.filter((x) => x.am).map((x) => x.m), p = l.filter((x) => !x.am).map((x) => x.m);
          return { d, a: avg(a), ka: a.length, p: avg(p), kp: p.length };
        });
        const top = Math.max(30, ...per.flatMap((o) => [o.a ?? 0, o.p ?? 0]));
        const topH = Math.max(30, ...hv.map((o) => o.v ?? 0));
        const PH = 110;
        const Bar = ({ v, col, label, w }: { v: number | null; col: string; label: string; w: number }) => (
          <TouchableOpacity disabled={v == null} activeOpacity={0.8} onPress={() => setPick(label)}
            style={{ width: w, height: v == null ? 0 : Math.max(2, (v / (w > 12 ? topH : top)) * PH), backgroundColor: col,
              borderTopLeftRadius: 3, borderTopRightRadius: 3 }} />);
        const DOW = fr ? ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        return (<>
          <Text style={h3}>{fr ? "PAR JOUR · MATIN / APRÈS-MIDI" : "BY DAY · MORNING / AFTERNOON"}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", alignItems: "flex-end", height: PH + 30, borderBottomWidth: 0 }}>
              {per.map((o) => { const dt = new Date(o.d + "T12:00:00"); return (
                <View key={o.d} style={{ width: 30, alignItems: "center" }}>
                  <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: PH, borderBottomWidth: 1, borderBottomColor: Colors.border }}>
                    <Bar v={o.a} col={AM} w={10} label={`${DOW[dt.getDay()]} ${dt.getDate()} · ${fr ? "matin" : "morning"} · ${fmt(o.a)} · ${n(o.ka)}`} />
                    <Bar v={o.p} col={PM} w={10} label={`${DOW[dt.getDay()]} ${dt.getDate()} · ${fr ? "après-midi" : "afternoon"} · ${fmt(o.p)} · ${n(o.kp)}`} />
                  </View>
                  <Text style={{ fontSize: 9.5, color: Colors.t2, marginTop: 2 }}>{dt.getDate()}</Text>
                  <Text style={{ fontSize: 8.5, color: Colors.t3 }}>{DOW[dt.getDay()]}</Text>
                </View>); })}
            </View>
          </ScrollView>
          <Text style={h3}>{fr ? "PAR HEURE DE DÉBUT" : "BY START HOUR"}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
              {hv.map((o) => (
                <View key={o.h} style={{ width: 33, alignItems: "center" }}>
                  <View style={{ height: PH, justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: Colors.border, width: 33, alignItems: "center" }}>
                    <Bar v={o.v} col={o.h < 12 ? AM : PM} w={20} label={`${o.h}h · ${fmt(o.v)} · ${n(o.k)}`} />
                  </View>
                  <Text style={{ fontSize: 9.5, color: Colors.t2, marginTop: 2 }}>{o.h}h</Text>
                </View>))}
            </View>
          </ScrollView>
          <View style={{ flexDirection: "row", gap: 14, marginTop: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: AM, marginRight: 5 }} /><Text style={{ fontSize: 11, color: Colors.t2 }}>{fr ? "Matin" : "Morning"}</Text></View>
            <View style={{ flexDirection: "row", alignItems: "center" }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: PM, marginRight: 5 }} /><Text style={{ fontSize: 11, color: Colors.t2 }}>{fr ? "Après-midi" : "Afternoon"}</Text></View>
          </View>
        </>);
      })()}
      {pick && <Text style={{ marginTop: 8, fontSize: 12, fontWeight: "700", color: Colors.t1 }}>{pick}</Text>}
    </View>
  );
});
