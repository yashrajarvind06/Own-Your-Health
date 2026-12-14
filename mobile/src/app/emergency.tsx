import { useCallback, useState } from "react";
import { Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { router, Stack, useFocusEffect } from "expo-router";
import { File, Paths } from "expo-file-system";
import { useSession } from "@/lib/session";
import { API_BASE } from "@/lib/api";
import { colors } from "@/lib/theme";
import { Button, Card, Chip, Muted, ui } from "@/components/ui";
import NearbyHelp from "@/components/NearbyHelp";
import { FadeIn, Skeleton, SkeletonRows } from "@/components/Loading";
import { type Contact, joinContact, RELATIONS, splitContact, validMobile } from "@/lib/contact";
import { takeProfilePhoto } from "@/lib/photo";

type Profile = Record<string, any> & { exists?: boolean; card_token?: string };

const FIELDS: { key: string; label: string; multiline?: boolean }[] = [
  { key: "name", label: "Full name" },
  { key: "date_of_birth", label: "Date of birth (YYYY-MM-DD)" },
  { key: "phone", label: "Phone" },
  { key: "allergies", label: "Allergies", multiline: true },
  { key: "chronic_conditions", label: "Chronic conditions", multiline: true },
  { key: "medications", label: "Current medications", multiline: true },
  { key: "surgeries", label: "Past surgeries", multiline: true },
];
const BLOOD = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const GENDERS = [{ key: "male", label: "Male" }, { key: "female", label: "Female" }, { key: "other", label: "Other" }];
// Same stored values as the doctor web's form and the printed card
const PREGNANCY = [{ key: "pregnant", label: "Pregnant" }, { key: "not_pregnant", label: "Not pregnant" }, { key: "unknown", label: "Not sure" }];

// Offline copy (docx: works without internet, read-only). Web has no app file system, so it uses localStorage.
const cache = Platform.OS === "web"
  ? { save: async (p: Profile) => localStorage.setItem("emergency_card", JSON.stringify(p)),
      load: async (): Promise<Profile | null> => JSON.parse(localStorage.getItem("emergency_card") || "null"),
      qrUri: (token: string) => `${API_BASE}/api/emergency-qr/qr/${token}` }
  : { save: async (p: Profile) => {
        const f = new File(Paths.document, "emergency_card.json");
        f.write(JSON.stringify(p));
        if (p.card_token) await File.downloadFileAsync(`${API_BASE}/api/emergency-qr/qr/${p.card_token}`, new File(Paths.document, "emergency_qr.png"), { idempotent: true });
      },
      load: async (): Promise<Profile | null> => {
        const f = new File(Paths.document, "emergency_card.json");
        return f.exists ? JSON.parse(await f.text()) : null;
      },
      qrUri: () => new File(Paths.document, "emergency_qr.png").uri };

export default function EmergencyCard() {
  const { token, request } = useSession();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [offline, setOffline] = useState(false);
  const [loaded, setLoaded] = useState(false); // until the first answer, show a skeleton, not the "fill your profile" box
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Profile>({});
  const [contact, setContact] = useState<Contact | null>(null); // null until the contact fields are touched
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      if (!token) throw new Error("signed out");
      const p = await request<Profile>("/api/emergency-qr/me");
      setProfile(p.exists ? p : null);
      setOffline(false);
      if (p.exists) await cache.save(p).catch(() => {});
    } catch {
      setProfile(await cache.load().catch(() => null));
      setOffline(true);
    } finally {
      setLoaded(true);
    }
  }, [token, request]);

  useFocusEffect(useCallback(() => { load(); }, [load])); // reload after the health profile is filled in

  const save = async () => {
    setError(null);
    const dob = (draft.date_of_birth ?? profile?.date_of_birth ?? "").trim();
    if (dob && !parseDob(dob)) return setError("Enter the date of birth as a real past date, YYYY-MM-DD (e.g. 1990-04-25).");
    if (contact && (contact.name.trim() || contact.relation.trim() || contact.phone) && !validMobile(contact.phone)) {
      return setError("Enter the emergency contact's 10-digit mobile number (starting with 6, 7, 8 or 9).");
    }
    setBusy(true);
    try {
      const { exists, card_token, patient_id, ...fields } = { ...profile, ...draft, ...(contact ? { emergency_contact: joinContact(contact) } : {}) } as Profile;
      await request("/api/emergency-qr/save", { method: "POST", body: JSON.stringify(fields) });
      setEditing(false);
      setDraft({});
      setContact(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    const v = { ...profile, ...draft };
    const set = (k: string, val: string) => setDraft({ ...draft, [k]: val });
    const c = contact ?? splitContact(v.emergency_contact);
    const setC = (k: keyof Contact, val: string) => { setContact({ ...c, [k]: val }); setError(null); };
    const phoneBad = c.phone.length > 0 && !validMobile(c.phone);
    const snap = async () => {
      setError(null);
      try {
        const photo = await takeProfilePhoto();
        if (photo) set("photo", photo);
      } catch (e: any) {
        setError(e.message ?? "Couldn't open the camera");
      }
    };
    const age = ageFrom(v.date_of_birth);
    const dobBad = (v.date_of_birth ?? "").trim().length === 10 && age == null; // only once fully typed
    return (
      <ScrollView style={ui.screen} contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: "Edit emergency card" }} />
        <NearbyHelp />
        <Muted>Shown to anyone who scans your emergency QR, without logging in. Keep it to what saves your life.</Muted>
        <Card>
          <Text style={ui.label}>Your photo</Text>
          <View style={[ui.row, { alignItems: "center", gap: 14 }]}>
            <Pressable style={styles.photoPick} onPress={snap} accessibilityRole="button" accessibilityLabel={v.photo ? "Retake your photo" : "Take your photo with the camera"}>
              {v.photo ? <Image source={{ uri: v.photo }} style={styles.photoImg} /> : <Ionicons name="camera" size={30} color={colors.primary} />}
            </Pressable>
            <View style={{ flex: 1, gap: 6 }}>
              <Muted>Helps responders confirm it's you. Face the camera in good light.</Muted>
              <View style={ui.row}>
                <Pressable onPress={snap} hitSlop={8} accessibilityRole="button"><Text style={styles.photoLink}>{v.photo ? "Retake" : "Take photo"}</Text></Pressable>
                {!!v.photo && <Pressable onPress={() => set("photo", "")} hitSlop={8} accessibilityRole="button"><Text style={[styles.photoLink, { color: colors.danger }]}>Remove</Text></Pressable>}
              </View>
            </View>
          </View>
        </Card>
        <Card>
          <Text style={ui.label}>Blood group</Text>
          <View style={ui.wrap}>{BLOOD.map((b) => <Chip key={b} label={b} on={v.blood_group === b} onPress={() => set("blood_group", b)} />)}</View>
          <Text style={ui.label}>Gender</Text>
          {/* Pregnancy is only asked of women; switching away clears it so it never shows for anyone else */}
          <View style={ui.wrap}>{GENDERS.map((g) => <Chip key={g.key} label={g.label} on={v.gender === g.key}
            onPress={() => setDraft({ ...draft, gender: g.key, ...(g.key !== "female" && { pregnancy_status: null }) })} />)}</View>
          {v.gender === "female" && (
            <>
              <Text style={ui.label}>Pregnancy</Text>
              <View style={ui.wrap}>{PREGNANCY.map((s) => <Chip key={s.key} label={s.label} on={v.pregnancy_status === s.key} onPress={() => set("pregnancy_status", s.key)} />)}</View>
            </>
          )}
          {FIELDS.map((f) => f.key === "date_of_birth" ? (
            <View key={f.key} style={{ gap: 4 }}>
              <View style={[ui.row, { alignItems: "flex-end" }]}>
                <View style={{ flex: 2, gap: 4 }}>
                  <Text style={ui.label}>{f.label}</Text>
                  <TextInput style={[ui.input, dobBad && { borderColor: colors.danger }]} value={v.date_of_birth ?? ""} onChangeText={(t) => set("date_of_birth", t)}
                    placeholder="e.g. 1990-04-25" placeholderTextColor="#6e7891" maxLength={10} accessibilityLabel={f.label} />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={ui.label}>Age</Text>
                  {/* Worked out from the birth date, never typed, so it can't go stale */}
                  <View style={[ui.input, styles.ageBox]} accessibilityLabel={age == null ? "Age, fill in date of birth" : `Age ${age} years`}>
                    <Text style={age == null ? styles.agePlaceholder : styles.ageValue}>{age == null ? "Auto" : `${age} yrs`}</Text>
                  </View>
                </View>
              </View>
              {dobBad && <Text style={ui.error}>Enter a real past date as YYYY-MM-DD, e.g. 1990-04-25.</Text>}
            </View>
          ) : (
            <View key={f.key} style={{ gap: 4 }}>
              <Text style={ui.label}>{f.label}</Text>
              <TextInput style={[ui.input, f.multiline && { minHeight: 60, textAlignVertical: "top" }]} value={v[f.key] ?? ""}
                onChangeText={(t) => set(f.key, t)} multiline={f.multiline} accessibilityLabel={f.label} />
            </View>
          ))}
        </Card>
        <Card>
          <Text style={styles.sectionTitle}>Emergency contact</Text>
          <Text style={ui.label}>Contact name</Text>
          <TextInput style={ui.input} value={c.name} onChangeText={(t) => setC("name", t)} placeholder="e.g. Ramesh Sharma" placeholderTextColor="#6e7891"
            maxLength={60} autoComplete="name" accessibilityLabel="Emergency contact name" />
          <Text style={ui.label}>Relationship</Text>
          <View style={ui.wrap}>{RELATIONS.map((r) => <Chip key={r} label={r} on={c.relation === r} onPress={() => setC("relation", r)} />)}</View>
          <TextInput style={ui.input} value={c.relation} onChangeText={(t) => setC("relation", t)} placeholder="Or type it, e.g. Uncle, Neighbour" placeholderTextColor="#6e7891"
            maxLength={20} accessibilityLabel="Relationship to you" />
          <Text style={ui.label}>Mobile number</Text>
          <TextInput style={[ui.input, phoneBad && { borderColor: colors.danger }]} value={c.phone} keyboardType="number-pad" maxLength={10}
            onChangeText={(t) => setC("phone", t.replace(/\D/g, ""))} placeholder="10-digit mobile number" placeholderTextColor="#6e7891"
            autoComplete="tel" accessibilityLabel="Emergency contact mobile number" />
          {phoneBad && <Text style={ui.error}>Enter a 10-digit mobile number starting with 6, 7, 8 or 9.</Text>}
        </Card>
        {error && !phoneBad && <Text style={ui.error}>{error}</Text>}
        <View style={ui.row}>
          {profile && <Button label="Cancel" kind="ghost" onPress={() => { setEditing(false); setDraft({}); setContact(null); setError(null); }} />}
          <View style={{ flex: 1 }}><Button label="Save card" onPress={save} busy={busy} /></View>
        </View>
      </ScrollView>
    );
  }

  const age = ageFrom(profile?.date_of_birth) ?? profile?.age;
  const born = profile?.date_of_birth && !isNaN(Date.parse(profile.date_of_birth))
    ? new Date(profile.date_of_birth).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null;
  const who = [age != null && `${age} yrs`, profile?.gender && cap(profile.gender), born].filter(Boolean).join(" · ");
  const allergies = split(profile?.allergies);
  const ec = splitContact(profile?.emergency_contact);
  const donor = (profile?.organ_donor_status ?? "").toLowerCase() === "yes" ? "Registered donor" : null;
  const pregnancy = profile?.gender === "female" ? PREGNANCY.find((s) => s.key === profile?.pregnancy_status)?.label : null;
  const rows = [
    { icon: "woman", tint: "#fce4ec", color: "#ad1457", label: "Pregnancy", value: pregnancy },
    { icon: "pulse", tint: "#e8f0fe", color: colors.primary, label: "Conditions", value: profile?.chronic_conditions },
    { icon: "medkit", tint: "#e6f4ea", color: colors.ok, label: "Medicines", value: profile?.medications },
    { icon: "bandage", tint: "#f3efff", color: colors.ai, label: "Past surgeries", value: profile?.surgeries },
    { icon: "heart", tint: "#fdecea", color: "#c62828", label: "Organ donor", value: donor },
  ].filter((r) => r.value) as { icon: keyof typeof Ionicons.glyphMap; tint: string; color: string; label: string; value: string }[];

  return (
    <ScrollView style={ui.screen} contentContainerStyle={[ui.content, { maxWidth: 560 }]}>
      <Stack.Screen options={{ title: "Emergency card" }} />
      {!loaded ? (
        <View style={{ gap: 14 }}>
          <Skeleton h={230} r={24} />
          <SkeletonRows count={3} label={false} />
        </View>
      ) : !profile && !offline ? (
        <>
          <Locked missing={["Blood group", "Emergency contact"]} />
          <NearbyHelp />
        </>
      ) : !profile ? (
        <>
          <NearbyHelp />
          <Muted>No emergency card saved on this phone yet. Sign in once with internet to download it.</Muted>
        </>
      ) : (
        <>
          <FadeIn>
          {/* The ID itself: everything a paramedic needs in one glance */}
          <LinearGradient colors={["#7f1414", "#b71c1c", "#d93a2f"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.id}>
            <View style={styles.ring1} />
            <View style={styles.ring2} />
            <View style={styles.idTop}>
              <View style={styles.brand}>
                <View style={styles.brandMark}><Ionicons name="pulse" size={14} color="#b71c1c" /></View>
                <Text style={styles.brandText}>EMERGENCY MEDICAL ID</Text>
              </View>
              <View style={styles.status}>
                <Ionicons name={offline ? "cloud-offline" : "cloud-done"} size={12} color="#fff" />
                <Text style={styles.statusText}>{offline ? "Offline copy" : "Offline"}</Text>
              </View>
            </View>
            <View style={styles.idMid}>
              {!!profile.photo && <Image source={{ uri: profile.photo }} style={styles.cardPhoto} accessibilityLabel={`Photo of ${profile.name ?? "the card holder"}`} />}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.name} numberOfLines={2}>{profile.name ?? "Your name"}</Text>
                {!!who && <Text style={styles.who}>{who}</Text>}
              </View>
              <View style={styles.drop} accessibilityLabel={`Blood group ${profile.blood_group ?? "not set"}`}>
                <Ionicons name="water" size={15} color="#b71c1c" />
                <Text style={styles.dropValue}>{profile.blood_group ?? "?"}</Text>
                <Text style={styles.dropLabel}>BLOOD</Text>
              </View>
            </View>
            <View style={styles.allergyStrip} accessibilityRole={allergies.length ? "alert" : undefined}>
              <Ionicons name={allergies.length ? "warning" : "checkmark-circle"} size={18} color="#fff" />
              <Text style={styles.allergyText} numberOfLines={2}>
                {allergies.length ? <>ALLERGIC TO  <Text style={{ fontWeight: "900" }}>{allergies.join("  ·  ")}</Text></> : profile.ready ? "No known allergies" : "Allergies not added yet"}
              </Text>
            </View>
          </LinearGradient>
          </FadeIn>

          {rows.length > 0 && (
            <View style={styles.list}>
              {rows.map((r, i) => (
                <View key={r.label} style={[styles.row, i < rows.length - 1 && styles.rowLine]}>
                  <View style={[styles.rowIcon, { backgroundColor: r.tint }]}><Ionicons name={r.icon} size={18} color={r.color} /></View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.small}>{r.label.toUpperCase()}</Text>
                    <Text style={styles.rowValue}>{r.value}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          {!!profile.emergency_contact && (
            <View style={styles.contact}>
              <View style={styles.contactIcon}><Ionicons name="people" size={20} color="#c62828" /></View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.small}>EMERGENCY CONTACT</Text>
                <Text style={styles.rowValue}>{ec.name || profile.emergency_contact}{ec.relation ? <Text style={styles.relation}>  {ec.relation}</Text> : null}</Text>
                {!!ec.phone && !!ec.name && <Text style={styles.phone}>{ec.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}</Text>}
              </View>
              {!!ec.phone && (
                <Pressable style={styles.callBtn} onPress={() => Linking.openURL(`tel:${ec.phone}`)} accessibilityRole="button" accessibilityLabel="Call emergency contact">
                  <Ionicons name="call" size={18} color="#fff" />
                </Pressable>
              )}
            </View>
          )}

          {!profile.ready && !offline && (
            <Locked missing={[!profile.blood_group && "Blood group", !hasContactNumber(profile.emergency_contact) && "Emergency contact"].filter(Boolean) as string[]} />
          )}

          {profile.ready && profile.card_token && (
            <View style={styles.qrCard}>
              <Text style={styles.qrTitle}>Scan in an emergency</Text>
              <View style={styles.qrFrame}>
                <Image source={{ uri: cache.qrUri(profile.card_token) }} style={styles.qr} accessibilityLabel="Emergency QR code" />
              </View>
              <Text style={styles.qrText}>Paramedics see this card instantly. No app, no login, always your latest details.</Text>
            </View>
          )}

          <NearbyHelp />
          {!offline && <Button label="Edit card" kind="ghost" onPress={() => setEditing(true)} />}
        </>
      )}
    </ScrollView>
  );
}

/** Shown instead of the QR until the health profile has what a responder needs most. */
function Locked({ missing }: { missing: string[] }) {
  return (
    <View style={styles.qrCard}>
      <View style={styles.lockIcon}><Ionicons name="lock-closed" size={24} color="#c62828" /></View>
      <Text style={styles.qrTitle}>Fill your health profile to get your QR</Text>
      <Text style={styles.qrText}>Your emergency QR is created as soon as your health profile has a blood group and an emergency contact.</Text>
      {missing.length > 0 && <Text style={styles.missing}>Still needed: {missing.join(" · ")}</Text>}
      <View style={{ alignSelf: "stretch" }}><Button label="Fill health profile" onPress={() => router.push("/complete-profile")} /></View>
    </View>
  );
}

// Same rule as the backend's card_ready: a number a responder can actually call
const hasContactNumber = (s?: string | null) => (s ?? "").replace(/\D/g, "").length >= 10;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const split = (s?: string | null) => (s ?? "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
/** A real past date in YYYY-MM-DD, else null (rejects 2000-02-30, which Date would quietly roll over). */
function parseDob(dob?: string | null): Date | null {
  const m = (dob ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] && d <= new Date() && +m[1] >= 1900 ? d : null;
}
function ageFrom(dob?: string | null): number | null {
  const d = parseDob(dob);
  if (!d) return null;
  const now = new Date();
  return now.getFullYear() - d.getFullYear() - (now < new Date(now.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0);
}

const soft = { shadowColor: "#1f2a44", shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 2 };
const styles = StyleSheet.create({
  id: { borderRadius: 24, padding: 20, paddingBottom: 16, gap: 18, overflow: "hidden", shadowColor: "#7f1414", shadowOpacity: 0.35, shadowRadius: 22, shadowOffset: { width: 0, height: 12 }, elevation: 6 },
  ring1: { position: "absolute", right: -80, top: -80, width: 260, height: 260, borderRadius: 130, borderWidth: 34, borderColor: "rgba(255,255,255,0.07)" },
  ring2: { position: "absolute", left: -60, bottom: -110, width: 220, height: 220, borderRadius: 110, backgroundColor: "rgba(0,0,0,0.12)" },
  idTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { flexDirection: "row", alignItems: "center", gap: 8 },
  brandMark: { width: 24, height: 24, borderRadius: 7, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  brandText: { color: "#fff", fontSize: 12, fontWeight: "900", letterSpacing: 1.3 },
  status: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "rgba(0,0,0,0.22)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  idMid: { flexDirection: "row", alignItems: "center", gap: 14 },
  name: { color: "#fff", fontSize: 30, fontWeight: "800", letterSpacing: -0.5 },
  who: { color: "#ffd8d4", fontSize: 14, fontWeight: "600" },
  drop: { width: 94, height: 94, borderRadius: 47, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", borderWidth: 4, borderColor: "rgba(255,255,255,0.45)" },
  dropLabel: { color: "#b71c1c", fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  dropValue: { color: "#b71c1c", fontSize: 30, fontWeight: "900", lineHeight: 32 },
  allergyStrip: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(0,0,0,0.25)", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11 },
  allergyText: { flex: 1, color: "#fff", fontSize: 14, fontWeight: "700", letterSpacing: 0.4 },
  list: { backgroundColor: colors.card, borderRadius: 20, paddingHorizontal: 16, ...soft },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 14 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#d5dbe5" },
  rowIcon: { width: 38, height: 38, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  rowValue: { color: colors.text, fontSize: 16, fontWeight: "700", lineHeight: 21 },
  small: { color: colors.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  contact: { flexDirection: "row", alignItems: "center", gap: 14, backgroundColor: colors.card, borderRadius: 20, padding: 16, ...soft },
  contactIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: "#fdecea", alignItems: "center", justifyContent: "center" },
  photoPick: { width: 88, height: 88, borderRadius: 44, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 2, borderColor: colors.border },
  photoImg: { width: 88, height: 88 },
  photoLink: { color: colors.primary, fontWeight: "700", marginRight: 16 },
  cardPhoto: { width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: "rgba(255,255,255,0.85)" },
  ageBox: { backgroundColor: "#f1f4f9", justifyContent: "center" },
  ageValue: { color: colors.text, fontSize: 16, fontWeight: "700" },
  agePlaceholder: { color: "#6e7891", fontSize: 16 },
  relation: { color: colors.muted, fontSize: 14, fontWeight: "600" },
  phone: { color: colors.muted, fontSize: 14, fontWeight: "600", letterSpacing: 0.3 },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800" },
  callBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.ok, alignItems: "center", justifyContent: "center" },
  qrCard: { alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: 22, padding: 20, ...soft },
  qrTitle: { color: colors.text, fontSize: 19, fontWeight: "800", textAlign: "center" },
  lockIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: "#fdecea", alignItems: "center", justifyContent: "center" },
  missing: { color: "#c62828", fontSize: 14, fontWeight: "700", textAlign: "center" },
  qrFrame: { padding: 10, borderRadius: 18, borderWidth: 3, borderColor: "#f4c7c3" },
  qr: { width: 200, height: 200 },
  qrText: { color: colors.muted, fontSize: 14, lineHeight: 19, textAlign: "center", maxWidth: 300 },
});
