import { useState } from "react";
import { GestureResponderEvent, LayoutChangeEvent, Platform, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { colors } from "@/lib/theme";

export type Point = { t: number; value: number };
export type Series = { name: string; color: string; points: Point[] };

const H = 180;
const PAD = { top: 14, right: 16, bottom: 26, left: 40 };
const GRID = "#e8edf3";
// SVG text defaults to a serif font on the web; match the app's system font there (native already does)
const FONT = Platform.OS === "web" ? "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" : undefined;

const fmtDate = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Ticks at round steps covering [lo, hi]: 4-5 horizontal grid lines. */
function niceTicks(lo: number, hi: number) {
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step; // top tick at or above the highest value, so no line is clipped
  const out: number[] = [];
  for (let v = start; v <= end + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/**
 * Line chart for one vital over time (2px lines, 8px dots with a surface ring, recessive grid).
 * `band` shades the normal range; tap or hover anywhere to read the nearest reading.
 */
export function TrendChart({ series, band, unit }: { series: Series[]; band?: [number, number]; unit: string }) {
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  const all = series.flatMap((s) => s.points);
  const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
  const vals = all.map((p) => p.value).concat(band ?? []);
  const lo0 = Math.min(...vals), hi0 = Math.max(...vals);
  const padY = (hi0 - lo0 || hi0 * 0.1 || 1) * 0.15;
  const ticks = niceTicks(lo0 - padY, hi0 + padY);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const t0 = times[0], t1 = times[times.length - 1];
  const iw = Math.max(1, w - PAD.left - PAD.right), ih = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + (t1 === t0 ? iw / 2 : ((t - t0) / (t1 - t0)) * iw);
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo || 1)) * ih;

  // Year ticks on the time axis, thinned so labels never collide
  const years: number[] = [];
  for (let yr = new Date(t0).getFullYear() + 1; yr <= new Date(t1).getFullYear(); yr++) years.push(new Date(yr, 0, 1).getTime());
  const showYears = years.filter((_, i) => years.length <= 6 || i % Math.ceil(years.length / 6) === 0);
  const sameYear = new Date(t0).getFullYear() === new Date(t1).getFullYear();

  const pick = (e: GestureResponderEvent | { nativeEvent: { locationX: number } }) => {
    const px = e.nativeEvent.locationX;
    let best = 0;
    times.forEach((t, i) => { if (Math.abs(x(t) - px) < Math.abs(x(times[best]) - px)) best = i; });
    setHover(best);
  };
  const ht = hover != null ? times[hover] : null;
  const tipLeft = ht != null ? Math.min(Math.max(x(ht) - 70, 0), Math.max(0, w - 140)) : 0;

  return (
    // Screen readers get the "Show all readings" list instead of the drawing
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={{ height: H }} accessible accessibilityLabel={`Chart of ${series.map((s) => s.name).join(" and ")}; open the readings list for values`}>
      {w > 0 && (
        <>
          <Svg width={w} height={H}>
            {band && <Rect x={PAD.left} width={iw} y={y(band[1])} height={Math.max(0, y(band[0]) - y(band[1]))} fill="#eaf6ee" />}
            {ticks.map((v) => (
              <G key={v}>
                <Line x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
                <SvgText fontFamily={FONT} x={PAD.left - 8} y={y(v) + 4} fontSize={11} fill={colors.muted} textAnchor="end">{v}</SvgText>
              </G>
            ))}
            {!sameYear && showYears.map((t) => (
              <G key={t}>
                <Line x1={x(t)} x2={x(t)} y1={PAD.top + ih} y2={PAD.top + ih + 4} stroke="#c3ccd8" />
                <SvgText fontFamily={FONT} x={x(t)} y={H - 6} fontSize={11} fill={colors.muted} textAnchor="middle">{new Date(t).getFullYear()}</SvgText>
              </G>
            ))}
            {sameYear && [t0, t1].map((t, i) => (
              <SvgText fontFamily={FONT} key={i} x={x(t)} y={H - 6} fontSize={11} fill={colors.muted} textAnchor={i ? "end" : "start"}>
                {new Date(t).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
              </SvgText>
            ))}
            {ht != null && <Line x1={x(ht)} x2={x(ht)} y1={PAD.top} y2={PAD.top + ih} stroke="#9aa5b5" strokeWidth={1} strokeDasharray="3,3" />}
            {series.map((s) => (
              <G key={s.name}>
                <Path d={s.points.map((p, i) => `${i ? "L" : "M"}${x(p.t)},${y(p.value)}`).join(" ")} stroke={s.color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                {s.points.map((p) => (
                  <Circle key={p.t} cx={x(p.t)} cy={y(p.value)} r={p.t === ht ? 5.5 : 4} fill={s.color} stroke={colors.card} strokeWidth={2} />
                ))}
              </G>
            ))}
          </Svg>
          {/* Hit area over the whole plot: tap/drag on phones, hover on desktop */}
          <View
            style={StyleSheet.absoluteFill}
            onStartShouldSetResponder={() => true}
            onResponderGrant={pick}
            onResponderMove={pick}
            {...({ onPointerMove: (e: { nativeEvent: { offsetX?: number; locationX?: number } }) => pick({ nativeEvent: { locationX: e.nativeEvent.offsetX ?? e.nativeEvent.locationX ?? 0 } }), onPointerLeave: () => setHover(null) } as object)}
          />
          {ht != null && (
            <View pointerEvents="none" style={[styles.tip, { left: tipLeft }]}>
              <Text style={styles.tipDate}>{fmtDate(ht)}</Text>
              {series.map((s) => {
                const p = s.points.find((q) => q.t === ht);
                return p ? (
                  <View key={s.name} style={styles.tipRow}>
                    <View style={[styles.swatch, { backgroundColor: s.color }]} />
                    <Text style={styles.tipValue}>{series.length > 1 ? `${s.name} ` : ""}{p.value} {unit}</Text>
                  </View>
                ) : null;
              })}
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tip: { position: "absolute", top: 0, width: 140, backgroundColor: "#1f2a44", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, gap: 3 },
  tipDate: { color: "#c9d3e3", fontSize: 11, fontWeight: "600" },
  tipRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  tipValue: { color: "#fff", fontSize: 13, fontWeight: "700" },
});
