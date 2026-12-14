import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "@/lib/session";
import { colors, purposeLabel } from "@/lib/theme";
import { Group, Muted, Row, pressFx } from "./ui";
import { FadeIn } from "./Loading";

type Entry = {
  session_id: number; doctor_name: string; access_type: string; reason: string;
  start_time: string; end_time: string; status: string; reports: { report_id: number; report_name: string; label?: string; accessed: boolean }[];
  events?: { at: string; kind: string; count: number | null }[];
};
type FamilyLog = { id: number; details: string; created_at: string };
type MyDoctor = { id: number; name: string; my_rating: number | null; trust: { score: number; rating_avg: number | null; rating_count: number } };

const STATUS: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: "Active", color: colors.ok }, EXPIRED: { label: "Ended", color: colors.muted }, REVOKED: { label: "Revoked", color: colors.danger },
};
const utc = (iso: string) => new Date(iso.endsWith("Z") ? iso : iso + "Z");
const time = (iso: string) => utc(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const day = (iso: string) => {
  const d = utc(iso), today = new Date();
  const diff = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
};
const span = (a: string, b: string) => {
  const m = Math.max(1, Math.round((utc(b).getTime() - utc(a).getTime()) / 60000));
  return m >= 1440 ? `${Math.round(m / 1440)} d` : m >= 60 ? `${Math.round(m / 60)} h` : `${m} min`;
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
// One line per event kind from /patient/access/history
const EVENT: Record<string, { icon: keyof typeof Ionicons.glyphMap; color: string; text: (n: number | null) => string }> = {
  REQUESTED: { icon: "hand-left-outline", color: colors.muted, text: () => "Asked to see your records" },
  ALLOWED: { icon: "checkmark-circle", color: colors.ok, text: () => "You allowed access" },
  SHARED: { icon: "share-outline", color: colors.primary, text: (n) => (n ? `You shared ${plural(n, "record")}` : "You shared records") },
  STOPPED: { icon: "remove-circle-outline", color: colors.danger, text: () => "You stopped sharing a record" },
  OPENED: { icon: "eye-outline", color: "#b8860b", text: (n) => (n ? `Opened ${plural(n, "record")}` : "Opened your records") },
  REVOKED: { icon: "close-circle", color: colors.danger, text: () => "Access ended by you" },
  EXPIRED: { icon: "time-outline", color: colors.muted, text: () => "Access ended, time ran out" },
};
const initials = (n: string) => n.replace(/^Dr\.?\s*/, "").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

/** A doctor's visit: the key facts up front, the full timeline on tap. */
function VisitCard({ e }: { e: Entry }) {
  const [open, setOpen] = useState(false);
  const s = STATUS[e.status] ?? { label: e.status, color: colors.muted };
  const events = e.events ?? [];
  const opens = events.filter((x) => x.kind === "OPENED").length;
  const emergency = e.access_type === "EMERGENCY";
  const ended = events.find((x) => x.kind === "REVOKED")?.at ?? e.end_time; // revoked early: how long it really lasted
  const purpose = emergency ? "Emergency override" : purposeLabel[e.reason]; // the backend's "General Consent" default says nothing
  return (
    <View style={styles.card}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={`${e.doctor_name}, ${s.label}. ${open ? "Hide" : "Show"} timeline`} style={({ pressed }) => [styles.cardHead, ...pressFx(pressed)]}>
        <View style={[styles.avatar, emergency && { backgroundColor: "#fdecea" }]}>
          {emergency ? <Ionicons name="medkit" size={18} color={colors.danger} /> : <Text style={styles.avatarText}>{initials(e.doctor_name)}</Text>}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>{e.doctor_name}</Text>
            <View style={[styles.pill, { backgroundColor: s.color + "1f" }]}><Text style={[styles.pillText, { color: s.color }]}>{s.label}</Text></View>
          </View>
          <Text style={styles.meta} numberOfLines={1}>{day(e.start_time)}, {time(e.start_time)} · {e.status === "ACTIVE" ? `until ${time(e.end_time)}` : span(e.start_time, ended)}{purpose ? ` · ${purpose}` : ""}</Text>
          <View style={styles.facts}>
            <Fact icon="document-text-outline" text={e.reports.length ? `${plural(e.reports.length, "record")} shared` : "Profile only"} />
            <Fact icon="eye-outline" text={opens ? `Opened ${opens}×` : "Not opened"} />
          </View>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.muted} />
      </Pressable>
      {open && (
        <FadeIn>
          <View style={styles.timeline}>
            {events.map((ev, i) => {
              const k = EVENT[ev.kind] ?? { icon: "ellipse-outline" as const, color: colors.muted, text: () => ev.kind };
              const last = i === events.length - 1;
              return (
                <View key={i} style={styles.step}>
                  <View style={styles.rail}>
                    <View style={[styles.dot, { borderColor: k.color }]}><Ionicons name={k.icon} size={14} color={k.color} /></View>
                    {!last && <View style={styles.line} />}
                  </View>
                  <View style={{ flex: 1, paddingBottom: last ? 0 : 14 }}>
                    <Text style={styles.stepText}>{k.text(ev.count)}</Text>
                    <Text style={styles.stepTime}>{day(ev.at)}, {time(ev.at)}</Text>
                  </View>
                </View>
              );
            })}
            {e.reports.length > 0 && (
              <View style={styles.files}>
                <Text style={styles.filesLabel}>Records shared</Text>
                {e.reports.map((r) => <Text key={r.report_id} style={styles.file} numberOfLines={1}>• {r.label ?? r.report_name}</Text>)}
              </View>
            )}
          </View>
        </FadeIn>
      )}
    </View>
  );
}

const Fact = ({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) => (
  <View style={styles.fact}><Ionicons name={icon} size={14} color={colors.muted} /><Text style={styles.factText}>{text}</Text></View>
);

const when = (iso: string) => new Date(iso.endsWith("Z") ? iso : iso + "Z").toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** docx: patients see who accessed their records (doctors and family), and rate the doctors they saw. */
export default function HistoryList() {
  const { request } = useSession();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [family, setFamily] = useState<FamilyLog[]>([]);
  const [doctors, setDoctors] = useState<MyDoctor[]>([]);

  const load = useCallback(async () => {
    const [h, f, d] = await Promise.all([
      request<Entry[]>("/patient/access/history").catch(() => []),
      request<FamilyLog[]>("/family/activity").catch(() => []),
      request<MyDoctor[]>("/doctors/mine").catch(() => []),
    ]);
    setEntries(h);
    setFamily(f);
    setDoctors(d);
  }, [request]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const rate = (id: number, n: number) =>
    request(`/doctors/${id}/feedback`, { method: "POST", body: JSON.stringify({ rating: n }) }).then(load).catch(() => {});

  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.section}>Doctors</Text>
      {entries.length === 0 ? (
        <Group><Row title="No doctor has accessed your records yet" last /></Group>
      ) : (
        <View style={{ gap: 10, marginBottom: 14 }}>
          {entries.map((e, i) => <FadeIn key={`${e.access_type}-${e.session_id}`} delay={i * 40}><VisitCard e={e} /></FadeIn>)}
        </View>
      )}

      <Group label="Family members">
        {family.length === 0 ? <Row title="No family activity" last /> : family.map((l, i) => (
          <Row key={l.id} title={l.details.replace(/^Action: family_/, "").replace(/_/g, " ").split(",")[0]}
            subtitle={`${l.details.match(/Delegate: ([^,]+)/)?.[1] ?? ""} · ${when(l.created_at)}`} last={i === family.length - 1} />
        ))}
      </Group>
      {doctors.length > 0 && (
        <Group label="Rate your doctors" footer="Ratings feed each doctor's trust score, which other patients see.">
          {doctors.map((d, i) => (
            <Row key={d.id} title={d.name} last={i === doctors.length - 1}
              subtitle={`Trust ${d.trust.score}/100${d.trust.rating_avg ? ` · ★${d.trust.rating_avg} from ${d.trust.rating_count}` : ""}`}
              right={
                <View style={styles.stars}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Pressable key={n} onPress={() => rate(d.id, n)} style={styles.star} accessibilityRole="button"
                      accessibilityLabel={`Rate ${d.name} ${n} star${n > 1 ? "s" : ""}`}>
                      <Ionicons name={(d.my_rating ?? 0) >= n ? "star" : "star-outline"} size={22} color="#b8860b" />
                    </Pressable>
                  ))}
                </View>
              } />
          ))}
        </Group>
      )}

      <Muted>Every view is recorded. Unusual access raises an alert on your Home screen.</Muted>
    </View>
  );
}

const styles = StyleSheet.create({
  stars: { flexDirection: "row" },
  star: { width: 32, height: 44, alignItems: "center", justifyContent: "center" },
  section: { fontSize: 13, fontWeight: "600", color: colors.muted, textTransform: "uppercase", letterSpacing: 0.4, marginLeft: 16, marginBottom: 2 },
  card: { backgroundColor: colors.card, borderRadius: 18, shadowColor: "#1f2a44", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2, overflow: "hidden" },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.primary, fontWeight: "700" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flexShrink: 1, fontSize: 17, fontWeight: "700", color: colors.text },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 14 },
  facts: { flexDirection: "row", gap: 14, marginTop: 2 },
  fact: { flexDirection: "row", alignItems: "center", gap: 4 },
  factText: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  timeline: { paddingHorizontal: 16, paddingBottom: 16, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginHorizontal: 0 },
  step: { flexDirection: "row", gap: 12, paddingTop: 12 },
  rail: { alignItems: "center", width: 28 },
  dot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, alignItems: "center", justifyContent: "center", backgroundColor: colors.card },
  line: { flex: 1, width: 2, backgroundColor: colors.border, marginTop: 2, marginBottom: -14 },
  stepText: { color: colors.text, fontSize: 15, fontWeight: "600" },
  stepTime: { color: colors.muted, fontSize: 13, marginTop: 1 },
  files: { marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: colors.bg, gap: 4 },
  filesLabel: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  file: { color: colors.text, fontSize: 14 },
});
