import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "@/lib/session";
import { colors } from "@/lib/theme";
import { Card, Muted, Segmented, ui } from "@/components/ui";
import { Skeleton } from "@/components/Loading";
import { Point, Series, TrendChart } from "@/components/TrendChart";

type Row = { date: string; bp_systolic: number | null; bp_diastolic: number | null; heart_rate: number | null; glucose: number | null; weight: number | null; temperature: string | null };
type Key = "bp_systolic" | "bp_diastolic" | "glucose" | "weight" | "heart_rate" | "temperature";

// Validated pair (dataviz validator: CVD and contrast pass on white); the second colour is only used for diastolic BP
const BLUE = "#257de0";
const ORANGE = "#eb6834";

// docx: support 4-5 common vitals only. Ranges are the usual adult reference values, shown as a shaded band.
const VITALS: { id: string; label: string; unit: string; lines: { key: Key; name: string; color: string }[]; band?: [number, number]; bandLabel?: string }[] = [
  { id: "bp", label: "Blood pressure", unit: "mmHg", lines: [{ key: "bp_systolic", name: "Systolic", color: BLUE }, { key: "bp_diastolic", name: "Diastolic", color: ORANGE }], band: [60, 120], bandLabel: "Normal below 120/80" },
  { id: "glucose", label: "Blood sugar", unit: "mg/dL", lines: [{ key: "glucose", name: "Sugar", color: BLUE }], band: [70, 99], bandLabel: "Fasting normal 70–99" },
  { id: "weight", label: "Weight", unit: "kg", lines: [{ key: "weight", name: "Weight", color: BLUE }] },
  { id: "heart_rate", label: "Heart rate", unit: "bpm", lines: [{ key: "heart_rate", name: "Pulse", color: BLUE }], band: [60, 100], bandLabel: "Resting normal 60–100" },
  { id: "temperature", label: "Temperature", unit: "°F", lines: [{ key: "temperature", name: "Temperature", color: BLUE }], band: [97, 99], bandLabel: "Normal 97–99" },
];

const RANGES = [{ key: "1y", label: "1 year" }, { key: "3y", label: "3 years" }, { key: "all", label: "All" }] as const;
type Range = (typeof RANGES)[number]["key"];

const toTime = (d: string) => new Date(`${d}T00:00:00`).getTime();
/** Temperatures arrive as text ("99.8 F", "37.2"); charted in °F. */
function num(key: Key, v: number | string | null): number | null {
  if (v == null) return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  if (!isFinite(n)) return null;
  return key === "temperature" && n < 45 ? Math.round((n * 9 / 5 + 32) * 10) / 10 : n;
}
/** One point per date (the last reading that day), oldest first. */
function points(rows: Row[], key: Key, from: number): Point[] {
  const byDay = new Map<number, number>();
  for (const r of rows) {
    const v = num(key, r[key]);
    if (v != null && toTime(r.date) >= from) byDay.set(toTime(r.date), v);
  }
  return [...byDay].sort((a, b) => a[0] - b[0]).map(([t, value]) => ({ t, value }));
}
const fmt = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function Trends() {
  const { request } = useSession();
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [range, setRange] = useState<Range>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    request<{ id: number }>("/user/me/profile")
      .then((me) => request<Row[]>(`/reports/trends/${me.id}`))
      .then(setRows).catch(() => {}).finally(() => setLoaded(true));
  }, [request]);

  const from = range === "all" ? 0 : now - (range === "1y" ? 1 : 3) * 365 * 864e5;
  const charts = VITALS.map((v) => ({ ...v, series: v.lines.map((l) => ({ name: l.name, color: l.color, points: points(rows, l.key, from) })) as Series[] }))
    .filter((c) => c.series[0].points.length > 0);
  const anyData = VITALS.some((v) => points(rows, v.lines[0].key, 0).length > 0);

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.content}>
      <Stack.Screen options={{ title: "Health trends" }} />
      {!loaded && <><Skeleton h={36} r={10} /><Skeleton h={220} r={18} /><Skeleton h={220} r={18} /></>}
      {loaded && !anyData && <Muted>No values found yet. Trends appear when uploaded reports contain BP, sugar, weight, heart rate or temperature.</Muted>}
      {anyData && <Segmented options={[...RANGES]} value={range} onChange={setRange} />}
      {anyData && charts.length === 0 && <Muted>No readings in this period. Try a longer range.</Muted>}

      {charts.map((c) => {
        const main = c.series[0].points;
        const last = main[main.length - 1], prev = main[main.length - 2];
        const second = c.series[1]?.points.find((p) => p.t === last.t);
        const outside = c.band && (last.value > c.band[1] || last.value < c.band[0]);
        const diff = prev ? Math.round((last.value - prev.value) * 10) / 10 : null;
        return (
          <Card key={c.id} style={{ gap: 12 }}>
            <View style={styles.head}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.label}>{c.label.toUpperCase()}</Text>
                <Text style={styles.latest}>
                  {last.value}{second ? `/${second.value}` : ""}<Text style={styles.unit}> {c.unit}</Text>
                </Text>
                <Text style={styles.sub}>
                  Latest, {fmt(last.t)}
                  {diff != null && diff !== 0 ? `  ·  ${diff > 0 ? "▲" : "▼"} ${Math.abs(diff)} since previous` : diff === 0 ? "  ·  same as previous" : ""}
                </Text>
              </View>
              {c.band && (
                <View style={[styles.status, outside ? styles.statusOut : styles.statusIn]}>
                  <Ionicons name={outside ? "alert-circle" : "checkmark-circle"} size={14} color={outside ? colors.warn : colors.ok} />
                  <Text style={[styles.statusText, { color: outside ? colors.warn : colors.ok }]}>{outside ? (last.value > c.band[1] ? "Above range" : "Below range") : "In range"}</Text>
                </View>
              )}
            </View>

            <TrendChart series={c.series} band={c.band} unit={c.unit} />

            <View style={styles.legend}>
              {c.series.length > 1 && c.series.map((s) => (
                <View key={s.name} style={styles.legendItem}>
                  <View style={[styles.swatch, { backgroundColor: s.color }]} />
                  <Text style={styles.legendText}>{s.name}</Text>
                </View>
              ))}
              {c.bandLabel && (
                <View style={styles.legendItem}>
                  <View style={[styles.swatch, styles.bandSwatch]} />
                  <Text style={styles.legendText}>{c.bandLabel}</Text>
                </View>
              )}
            </View>

            <Pressable onPress={() => setOpen(open === c.id ? null : c.id)} accessibilityRole="button" accessibilityState={{ expanded: open === c.id }} style={styles.toggle}>
              <Text style={styles.toggleText}>{open === c.id ? "Hide readings" : `Show all ${main.length} readings`}</Text>
              <Ionicons name={open === c.id ? "chevron-up" : "chevron-down"} size={16} color={colors.primary} />
            </Pressable>
            {open === c.id && (
              <View>
                {[...main].reverse().map((p) => {
                  const s2 = c.series[1]?.points.find((q) => q.t === p.t);
                  return (
                    <View key={p.t} style={styles.reading}>
                      <Text style={styles.readingDate}>{fmt(p.t)}</Text>
                      <Text style={styles.readingValue}>{p.value}{s2 ? `/${s2.value}` : ""} {c.unit}</Text>
                    </View>
                  );
                })}
              </View>
            )}
          </Card>
        );
      })}
      <Muted>Values are read from your reports and may contain errors. Shaded bands are typical adult ranges, not personal targets. Not medical advice.</Muted>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1.1 },
  latest: { color: colors.text, fontSize: 28, fontWeight: "800", letterSpacing: -0.5 },
  unit: { color: colors.muted, fontSize: 14, fontWeight: "600", letterSpacing: 0 },
  sub: { color: colors.muted, fontSize: 13 },
  status: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  statusIn: { backgroundColor: "#e6f4ea" },
  statusOut: { backgroundColor: "#fdf3e1" },
  statusText: { fontSize: 12, fontWeight: "700" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 5 },
  bandSwatch: { borderRadius: 2, backgroundColor: "#eaf6ee", borderWidth: 1, borderColor: "#b9dfc5" },
  legendText: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  toggle: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", minHeight: 32 },
  toggleText: { color: colors.primary, fontSize: 14, fontWeight: "700" },
  reading: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  readingDate: { color: colors.muted, fontSize: 14 },
  readingValue: { color: colors.text, fontSize: 14, fontWeight: "700" },
});
