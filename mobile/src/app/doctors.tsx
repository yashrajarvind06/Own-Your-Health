import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Stack } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "@/lib/session";
import { colors, purposeLabel } from "@/lib/theme";
import { Button, Card, Chip, Heading, Muted, ui } from "@/components/ui";

type Doctor = {
  id: number; name: string; hpr_id: string | null; specialization: string | null; hospital: string | null;
  area: string | null; experience: number; qualification: string | null; verified: boolean; trust_score?: number;
};
type Filters = { specialties: string[]; hospitals: string[]; areas: string[] };
type Picked = { specialty: string; area: string; hospital: string };
const NONE: Picked = { specialty: "", area: "", hospital: "" };

/** One labelled row of filter chips that scrolls sideways; tapping the chosen chip again clears it. */
function FilterRow({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (v: string) => void }) {
  if (options.length === 0) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={ui.label}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
        <Chip label="All" on={!value} onPress={() => onChange("")} />
        {options.map((o) => <Chip key={o} label={o.replace(/, Pune$/, "")} on={value === o} onPress={() => onChange(value === o ? "" : o)} />)}
      </ScrollView>
    </View>
  );
}

/** Patient-initiated access: find an HPR-verified doctor by name, specialty, area or hospital and invite them to see your records. */
export default function FindDoctors() {
  const { request } = useSession();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Picked>(NONE);
  const [top, setTop] = useState<Doctor[]>([]);
  const [others, setOthers] = useState<Doctor[]>([]);
  const [filters, setFilters] = useState<Filters>({ specialties: [], hospitals: [], areas: [] });
  const [loading, setLoading] = useState(true);
  const [purpose, setPurpose] = useState("TREATMENT");
  const [sent, setSent] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => {
      setLoading(true);
      const qs = new URLSearchParams({ q, ...picked }).toString();
      request<{ top_doctors: Doctor[]; other_doctors: Doctor[]; filters?: Filters }>(`/doctors/search?${qs}`)
        .then((r) => {
          if (stale) return; // a newer search has started
          setTop(r.top_doctors); setOthers(r.other_doctors); setError(null);
          if (r.filters) setFilters(r.filters);
        })
        .catch((e) => !stale && setError(e.message))
        .finally(() => !stale && setLoading(false));
    }, 300); // debounce typing
    return () => { stale = true; clearTimeout(t); };
  }, [q, picked, request]);

  const pick = (key: keyof Picked) => (v: string) => setPicked((p) => ({ ...p, [key]: v }));
  const anyFilter = !!(q || picked.specialty || picked.area || picked.hospital);

  const invite = async (id: number) => {
    setError(null);
    try {
      await request("/access/request-direct", { method: "POST", body: JSON.stringify({ doctor_id: id, reason: purpose }) });
      setSent((s) => [...s, id]);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const card = (d: Doctor) => (
    <Card key={d.id}>
      <View style={styles.top}>
        <Text style={styles.name}>{d.name}</Text>
        {d.verified && <Text style={styles.verified}><Ionicons name="shield-checkmark" size={13} /> HPR verified</Text>}
      </View>
      {d.verified && (
        <>
          <Text style={styles.spec}>{[d.specialization, d.experience ? `${d.experience} yrs experience` : null].filter(Boolean).join(" · ")}</Text>
          {d.hospital && (
            <View style={styles.line}>
              <Ionicons name="business-outline" size={14} color={colors.muted} />
              <Muted>{d.hospital}</Muted>
            </View>
          )}
          {d.area && (
            <View style={styles.line}>
              <Ionicons name="location-outline" size={14} color={colors.muted} />
              <Muted>{d.area}</Muted>
            </View>
          )}
        </>
      )}
      {d.trust_score !== undefined && <Text style={{ color: colors.text }}>Trust score <Text style={{ fontWeight: "700" }}>{d.trust_score}/100</Text></Text>}
      <View style={{ alignItems: "flex-end" }}>
        {sent.includes(d.id) ? <Muted>Invite sent — waiting for the doctor</Muted> : (
          <Button label="Invite to my records" onPress={() => invite(d.id)} disabled={!d.verified} />
        )}
      </View>
    </Card>
  );

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "Find doctors" }} />
      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput style={styles.searchInput} value={q} onChangeText={setQ} placeholder="Try cardiac, Baner or a name"
          placeholderTextColor={colors.muted} accessibilityLabel="Search doctors" autoCorrect={false} />
        {q !== "" && (
          <Pressable onPress={() => setQ("")} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <FilterRow label="Specialty" options={filters.specialties} value={picked.specialty} onChange={pick("specialty")} />
      <FilterRow label="Area" options={filters.areas} value={picked.area} onChange={pick("area")} />
      <FilterRow label="Hospital" options={filters.hospitals} value={picked.hospital} onChange={pick("hospital")} />

      <Text style={ui.label}>Purpose of the invite</Text>
      <View style={ui.wrap}>
        {Object.entries(purposeLabel).map(([k, v]) => <Chip key={k} label={v} on={purpose === k} onPress={() => setPurpose(k)} />)}
      </View>
      {error && <Text style={ui.error}>{error}</Text>}

      <View style={styles.resultsHead}>
        <Heading>Verified doctors</Heading>
        {anyFilter && (
          <Pressable onPress={() => { setQ(""); setPicked(NONE); }} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.clear}>Clear all</Text>
          </Pressable>
        )}
      </View>
      <Text style={{ color: colors.muted }} accessibilityLiveRegion="polite">{loading ? "Searching…" : `${top.length} ${top.length === 1 ? "doctor" : "doctors"} found`}</Text>
      {!loading && top.length === 0 && <Muted>No verified doctors match. Try another specialty or area.</Muted>}
      {top.map(card)}
      {others.length > 0 && (
        <>
          <Heading>Not yet verified</Heading>
          <Muted>Only HPR-verified doctors can be invited.</Muted>
          {others.map(card)}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  name: { fontSize: 16, fontWeight: "700", color: colors.text, flexShrink: 1 },
  verified: { color: colors.ok, fontWeight: "600", fontSize: 12 },
  spec: { color: colors.text, fontWeight: "600" },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  searchBox: {
    flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, paddingHorizontal: 12,
  },
  searchInput: { flex: 1, paddingVertical: 12, fontSize: 16, color: colors.text },
  resultsHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  clear: { color: colors.primary, fontWeight: "600" },
});
