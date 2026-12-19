import { type ReactNode, useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Platform, StyleSheet, Text, View, type DimensionValue, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/lib/theme";

const native = Platform.OS !== "web";

/** True when the phone asks for less motion; loaders then hold still instead of pulsing. */
export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

/** One grey placeholder block that gently pulses while the real content loads. */
export function Skeleton({ w = "100%", h = 14, r = 8, style }: { w?: DimensionValue; h?: number; r?: number; style?: ViewStyle }) {
  const reduce = useReduceMotion();
  const pulse = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 750, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [reduce, pulse]);
  const opacity = reduce ? 0.7 : pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] });
  return <Animated.View style={[{ width: w, height: h, borderRadius: r, backgroundColor: "#e3e9f2", opacity }, style]} />;
}

/** A card of list rows (icon, title, line) in the shape of the app's grouped lists. */
export function SkeletonRows({ count = 3, label = true }: { count?: number; label?: boolean }) {
  return (
    <View style={{ gap: 8 }} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {label && <Skeleton w={90} h={12} style={{ marginLeft: 16 }} />}
      <View style={styles.card}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[styles.row, i < count - 1 && styles.line]}>
            <Skeleton w={36} h={36} r={10} />
            <View style={{ flex: 1, gap: 8 }}>
              <Skeleton w={`${55 + ((i * 17) % 30)}%`} h={14} />
              <Skeleton w={`${75 - ((i * 13) % 25)}%`} h={12} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** A card-shaped placeholder (icon, title, two lines) for a single summary card. */
export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  return (
    <View style={[styles.card, styles.row, { paddingVertical: 16 }]} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <Skeleton w={44} h={44} r={12} />
      <View style={{ flex: 1, gap: 8 }}>
        <Skeleton w="50%" h={15} />
        {Array.from({ length: lines }, (_, i) => <Skeleton key={i} w={i ? "65%" : "90%"} h={12} />)}
      </View>
    </View>
  );
}

/**
 * Fades and lifts its children in once (ease-out, 260 ms), so loaded content replaces the skeleton smoothly.
 * Give list items delay={index * 40} so they arrive one after another instead of all at once.
 */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: ViewStyle }) {
  const reduce = useReduceMotion();
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: reduce ? 0 : 260, delay: reduce ? 0 : Math.min(delay, 320), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v, delay, reduce]);
  const translateY = v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });
  return <Animated.View style={[{ opacity: v, transform: [{ translateY }] }, style]}>{children}</Animated.View>;
}

/** A step's tick pops in with a small spring the moment the step finishes. */
function Tick() {
  const v = useState(() => new Animated.Value(0.4))[0];
  useEffect(() => { Animated.spring(v, { toValue: 1, friction: 5, tension: 180, useNativeDriver: true }).start(); }, [v]);
  return <Animated.View style={{ transform: [{ scale: v }] }}><Ionicons name="checkmark-circle" size={20} color={colors.primary} /></Animated.View>;
}

// Real work is uneven: opening a file is quick, reading and writing take longer. Each step's share of `every`.
const PACE = [0.6, 1.4, 1.8, 1.2, 0.9, 1.5];

/**
 * A checklist that walks through what the server is doing (reading the file, finding values, writing the summary),
 * with a bar that keeps creeping forward and a seconds counter, so a long wait never looks frozen.
 * shortcut: the backend reports only pending or done, so steps advance on uneven timers and the last one waits
 * for the real answer; replace the timers with real stages if the backend starts streaming progress.
 */
export function AiSteps({ steps, done = false, every = 1800, title, compact }: { steps: string[]; done?: boolean; every?: number; title?: string; compact?: boolean }) {
  const [step, setStep] = useState(0);
  const [secs, setSecs] = useState(0);
  const bar = useState(() => new Animated.Value(0))[0];
  const last = steps.length - 1;
  const current = done ? steps.length : step;
  useEffect(() => {
    if (done || step >= last) return;
    const t = setTimeout(() => setStep(step + 1), every * PACE[step % PACE.length]);
    return () => clearTimeout(t);
  }, [step, done, last, every]);
  useEffect(() => {
    const t = setInterval(() => setSecs((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    // the bar eases toward the end of the current step; on the last step it slows right down and never reaches 100% on its own
    const waiting = !done && current >= last;
    Animated.timing(bar, {
      toValue: done ? 1 : waiting ? 0.95 : (current + 1) / steps.length,
      duration: done ? 250 : waiting ? 15000 : every * PACE[current % PACE.length],
      easing: Easing.out(Easing.cubic), useNativeDriver: native,
    }).start();
  }, [current, done, last, steps.length, every, bar]);
  const slow = !done && current >= last && secs >= 15;

  return (
    <View style={[styles.steps, compact && styles.compact]} accessibilityLiveRegion="polite" accessibilityLabel={steps[Math.min(current, last)]}>
      {!!title && (
        <View style={styles.head}>
          <Ionicons name="sparkles" size={16} color={colors.ai} />
          <Text style={[styles.title, { flex: 1 }]}>{title}</Text>
          <Text style={styles.secs}>{secs}s</Text>
        </View>
      )}
      <View style={styles.track}><Animated.View style={[styles.fill, { transform: [{ scaleX: bar }] }]} /></View>
      {steps.map((s, i) => (
        <View key={s} style={styles.step}>
          {i < current ? <Tick />
            : i === current ? <ActivityIndicator size="small" color={colors.ai} style={{ width: 20 }} />
            : <Ionicons name="ellipse-outline" size={20} color="#b8c2d3" />}
          <Text style={[styles.stepText, i > current && { color: colors.muted }, i === current && { fontWeight: "700" }]}>{s}{i === current ? "…" : ""}</Text>
        </View>
      ))}
      {slow && <Text style={styles.slow}>Still working. Long or handwritten documents take a little longer.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 14, paddingHorizontal: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  steps: { backgroundColor: colors.card, borderRadius: 16, padding: 16, gap: 12 },
  compact: { padding: 12, gap: 9, alignSelf: "flex-start", minWidth: 240 },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.aiSoft, overflow: "hidden" },
  fill: { height: 4, width: "100%", backgroundColor: colors.ai, transformOrigin: "left" },
  step: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepText: { color: colors.text, fontSize: 15 },
  secs: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  slow: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
