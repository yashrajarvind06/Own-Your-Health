import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "@/lib/session";
import { colors, purposeLabel } from "@/lib/theme";
import { AlertBanner, LiveAccess, NotificationsSheet, requestWatch, type AlertItem, type LiveSession } from "@/components/HomeLive";
import SummaryCard, { type Summary } from "@/components/SummaryCard";
import { Muted, pressFx, ui, WIDE } from "@/components/ui";
import { FadeIn, Skeleton, SkeletonCard } from "@/components/Loading";
import CoachMarks, { type CoachStep } from "@/components/CoachMarks";

type ViewRef = ComponentRef<typeof View>;

type Icon = keyof typeof Ionicons.glyphMap;
type Service = { label: string; sub: string; icon: Icon; tint: string; color: string; href: string };

// First four show as tiles; "View all" reveals the rest (the reference's "Our Services")
const SERVICES: Service[] = [
  { label: "Upload", sub: "Add a record", icon: "cloud-upload", tint: "#e3f2fd", color: colors.primary, href: "/upload" },
  { label: "Emergency", sub: "Offline card", icon: "medkit", tint: "#fdecea", color: colors.danger, href: "/emergency" },
  { label: "Share", sub: "Expiring link", icon: "share-social", tint: "#fff8e1", color: colors.warn, href: "/share" },
  { label: "Doctors", sub: "Find & invite", icon: "search", tint: "#e0f7fa", color: "#00838f", href: "/doctors" },
  { label: "Ask", sub: "Records chatbot", icon: "chatbubbles", tint: "#ede7f6", color: "#5e35b1", href: "/assistant" },
  { label: "Trends", sub: "BP, sugar, weight", icon: "pulse", tint: "#e8f5e9", color: colors.ok, href: "/trends" },
  { label: "History", sub: "Who saw what", icon: "time", tint: "#eceff1", color: "#455a64", href: "/history" },
  { label: "Family", sub: "Caregivers", icon: "people", tint: "#fce4ec", color: "#ad1457", href: "/family" },
];

const PROMISES: { icon: Icon; title: string; text: string }[] = [
  { icon: "lock-closed", title: "Nothing without consent", text: "Doctors see only what you approve, for the purpose they state." },
  { icon: "timer", title: "Time-limited & revocable", text: "Access expires on its own. Revoke anytime, effective instantly." },
  { icon: "eye", title: "Every view is logged", text: "Unusual access raises an alert to you, never silently." },
  { icon: "finger-print", title: "Tamper-evident", text: "Every upload is fingerprinted (SHA-256), so changes show." },
];

type Pending = { id: number; doctor_name: string | null; access_reason: string | null; doctor_trust?: { score: number; hospital: string | null } };
// Same fields as the Complete your profile screen, in the order the reminder asks for them
const PROFILE_FIELDS = [["blood_group", "blood group"], ["allergies", "allergies"], ["chronic_diseases", "conditions"], ["medications", "medicines"], ["emergency_contact", "emergency contact"]] as const;
type Rec = { id: number; record_type: string; record_date: string; one_line_summary: string };

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

function SectionHead({ title, action, onPress }: { title: string; action?: string; onPress?: () => void }) {
  return (
    <View style={styles.secHead}>
      <Text style={styles.secTitle}>{title}</Text>
      {action && <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button"><Text style={styles.secLink}>{action} ›</Text></Pressable>}
    </View>
  );
}

/** "Book Appointment" in the reference becomes the doctor-scan QR (it expires, so it's made on demand).
 *  While a doctor has access, the whole card switches to who is viewing and what they can see. */
type Qr = { png: string; until: number };

function QrCard({ onOpen, live, png }: { onOpen: () => void; live: LiveSession[]; png: string | null }) {
  return (
    <LinearGradient colors={["#0b57d0", "#1a73e8"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
      <View style={styles.heroBlob} />
      {live.length > 0 ? <LiveAccess sessions={live} onShowQr={onOpen} /> : (
      <View style={styles.heroRow}>
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={styles.heroTitle}>My Health QR</Text>
        <Text style={styles.heroText}>Show it to your doctor. You approve what they see.</Text>
        <Pressable style={({ pressed }) => [styles.heroBtn, ...pressFx(pressed)]} onPress={onOpen} accessibilityRole="button">
          <Text style={styles.heroBtnText}>{png ? "Show larger" : "Generate QR"}</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.primary} />
        </Pressable>
      </View>
      <Pressable style={({ pressed }) => [styles.heroQr, ...pressFx(pressed)]} onPress={onOpen} accessibilityLabel={png ? "My QR code, tap to enlarge" : "Generate my QR code"}>
        {png ? <Image source={{ uri: `data:image/png;base64,${png}` }} style={styles.heroQrImg} /> : <Ionicons name="qr-code" size={52} color={colors.primary} />}
      </Pressable>
      </View>
      )}
    </LinearGradient>
  );
}

/** The code lives in Home, so it stays on the blue card after this sheet closes. */
function QrSheet({ visible, onClose, qr, setQr }: { visible: boolean; onClose: () => void; qr: Qr | null; setQr: (q: Qr | null) => void }) {
  const { request } = useSession();
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(async () => {
    setError(null);
    setQr(null);
    try {
      const res = await request<{ png_base64: string; expires_in_seconds: number }>("/qr/generate-image", { method: "POST", body: "{}" });
      setQr({ png: res.png_base64, until: Date.now() + res.expires_in_seconds * 1000 });
    } catch (e: any) {
      setError(`Couldn't create your QR: ${e.message}`);
    }
  }, [request, setQr]);

  // While the code is on screen, check for a scan every 2 s; on one, close and let the request popup take over at once
  useEffect(() => {
    if (!visible) return;
    let before: Set<number> | null = null;
    const check = () => request<Pending[]>("/access/requests/pending").then((p) => {
      if (!before) { before = new Set(p.map((x) => x.id)); return; }
      if (p.some((x) => !before!.has(x.id))) { onClose(); requestWatch.refresh(); }
    }).catch(() => {});
    check();
    const t = setInterval(check, 2000);
    return () => clearInterval(t);
  }, [visible, request, onClose]);

  // Reuse the code on the card while it's valid; make a new one only when there is none or it expired
  useEffect(() => { if (visible && !(qr && qr.until > Date.now())) generate(); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!qr) return;
    const tick = () => setLeft(Math.max(0, Math.round((qr.until - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [qr]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <Text style={styles.sheetTitle}>Show this to your doctor</Text>
        <Muted>Scanning it sends you an access request. Nothing is shared until you approve.</Muted>
        <View style={styles.qrFrame}>
          {qr && left > 0 ? (
            <Image source={{ uri: `data:image/png;base64,${qr.png}` }} style={styles.qrImg} accessibilityLabel="My QR code for doctors" />
          ) : error ? (
            <Text style={ui.error}>{error}</Text>
          ) : qr ? (
            <Pressable onPress={generate} style={{ alignItems: "center", gap: 6 }} accessibilityRole="button">
              <Ionicons name="refresh" size={36} color={colors.primary} />
              <Text style={{ color: colors.primary, fontWeight: "700" }}>Expired — tap for a new code</Text>
            </Pressable>
          ) : (
            <Muted>Creating your code…</Muted>
          )}
        </View>
        {qr && left > 0 && (
          <View style={styles.waiting} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.waitingText}>Waiting for your doctor to scan…</Text>
          </View>
        )}
        {qr && left > 0 && <Text style={styles.timer}>Valid for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} · stays on your card until then</Text>}
        {qr && left > 0 && (
          <Pressable style={({ pressed }) => [styles.newCode, ...pressFx(pressed)]} onPress={generate} accessibilityRole="button">
            <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
            <Text style={styles.newCodeText}>New code for another doctor</Text>
          </Pressable>
        )}
        <Muted>Each doctor who scans a code sends their own request, and you approve each one separately.</Muted>
        <Pressable style={({ pressed }) => [styles.done, ...pressFx(pressed)]} onPress={onClose} accessibilityRole="button"><Text style={styles.doneText}>Done</Text></Pressable>
      </View>
    </Modal>
  );
}

export default function Home() {
  const { request } = useSession();
  const wide = useWindowDimensions().width >= WIDE;
  const insets = useSafeAreaInsets(); // Home has no header bar, so keep clear of the notch/status bar
  const [name, setName] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [latest, setLatest] = useState<Rec | null | undefined>(undefined); // undefined = still loading
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  const [insights, setInsights] = useState<{ enabled: boolean; alerts: string[] } | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [live, setLive] = useState<LiveSession[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [banner, setBanner] = useState<AlertItem | null>(null);
  const bannered = useRef(new Set<number>()); // pop each alert up once per app session
  const [allServices, setAllServices] = useState(false);
  const [fullSnapshot, setFullSnapshot] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const closeQr = useCallback(() => setQrOpen(false), []); // stable, so the sheet's scan check isn't restarted
  const [qr, setQr] = useState<Qr | null>(null);
  const [, rerender] = useState(0);
  useEffect(() => { // redraw the card when the code expires, so it goes back to the Generate icon
    if (!qr) return;
    const t = setTimeout(() => rerender((n) => n + 1), Math.max(0, qr.until - Date.now()));
    return () => clearTimeout(t);
  }, [qr]);
  const qrPng = qr && qr.until > Date.now() ? qr.png : null;
  const [missing, setMissing] = useState<string[]>([]);
  // Once per account: Home tips for a new user; the server remembers when they're done.
  // The full tour is only opened by choice, from Profile.
  const [tipsOpen, setTipsOpen] = useState(false);
  const tipsStarted = useRef(false);
  const uploadRef = useRef<ViewRef>(null), qrRef = useRef<ViewRef>(null), emergencyRef = useRef<ViewRef>(null), bellRef = useRef<ViewRef>(null), askRef = useRef<ViewRef>(null);
  const coachSteps: CoachStep[] = [
    { target: uploadRef, icon: "cloud-upload", title: "Upload your documents here", text: "Add a lab report, prescription or scan. We read it and write a one-line summary for you." },
    { target: qrRef, icon: "qr-code", title: "Generate your QR here", text: "Show it to your doctor. They send a request, and nothing is shared until you approve." },
    { target: emergencyRef, icon: "medkit", title: "Set up your emergency card", text: "Add your blood group, allergies and who to call, so responders can help you." },
    { target: bellRef, icon: "notifications", title: "Requests and alerts land here", text: "Doctor access requests and unusual-access alerts show up on this bell." },
    { target: askRef, icon: "sparkles", title: "Ask about your records", text: "Ask in plain words, like “What was my last sugar reading?”" },
  ];
  const closeTips = () => {
    setTipsOpen(false);
    request("/user/me/onboarded", { method: "POST", body: "{}" }).catch(() => {});
  };

  useFocusEffect(useCallback(() => {
    request<Record<string, string | null>>("/auth/me/profile")
      .then((p) => setMissing(PROFILE_FIELDS.filter(([k]) => !p[k]?.trim()).map(([, label]) => label))).catch(() => {});
    request<{ display_name: string | null; onboarded: boolean }>("/user/me/profile").then((p) => {
      setName(p.display_name);
      if (p.onboarded || tipsStarted.current) return;
      tipsStarted.current = true;
      setTimeout(() => setTipsOpen(true), 600); // let Home lay out first, so the tips can find their buttons
    }).catch(() => {});
    request<Rec[]>("/reports/my").then((r) => setLatest(r[0] ?? null)).catch(() => setLatest(null));
    request<Summary>("/reports/summary").then(setSummary).catch(() => setSummary(null));
    request<{ enabled: boolean; alerts: string[] }>("/reports/insights").then(setInsights).catch(() => {});
  }, [request]));

  // Live data: refreshed every 15 s while Home is open, so new access and misuse alerts show up on their own
  const poll = useCallback(() => {
    request<Pending[]>("/access/requests/pending").then(setPending).catch(() => {});
    request<LiveSession[]>("/access/patient/active").then(setLive).catch(() => {});
    request<AlertItem[]>("/alerts").then((a) => {
      setAlerts(a);
      const fresh = a.find((x) => !x.seen && !bannered.current.has(x.id));
      if (fresh) { bannered.current.add(fresh.id); setBanner(fresh); }
    }).catch(() => {});
  }, [request]);
  useFocusEffect(useCallback(() => {
    poll();
    const t = setInterval(poll, 15000);
    return () => clearInterval(t);
  }, [poll]));

  const openNotifications = () => {
    setBanner(null);
    setNotifOpen(true);
    const unseen = alerts.filter((a) => !a.seen);
    setAlerts((all) => all.map((a) => ({ ...a, seen: true })));
    unseen.forEach((a) => request(`/alerts/${a.id}/seen`, { method: "POST", body: "{}" }).catch(() => {}));
  };
  const dismissBanner = useCallback(() => setBanner(null), []);

  const firstName = (name ?? "").split(" ")[0];
  const services = allServices ? SERVICES : SERVICES.slice(0, 4);
  const attention = alerts.filter((a) => !a.seen).length + pending.length;

  const header = (
    <>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hello}>{greeting()}{firstName ? `, ${firstName}` : ""}</Text>
          <Text style={styles.big}>Take care of{"\n"}your <Text style={{ color: colors.primary }}>health.</Text></Text>
        </View>
        <View style={{ alignItems: "flex-end", gap: 10 }}>
          <Pressable ref={bellRef} style={({ pressed }) => [styles.bell, ...pressFx(pressed)]} onPress={openNotifications} accessibilityRole="button"
            accessibilityLabel={attention ? `Notifications, ${attention} new` : "Notifications"}>
            <Ionicons name={attention ? "notifications" : "notifications-outline"} size={20} color={attention ? colors.primary : colors.text} />
            {attention > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{attention > 9 ? "9+" : attention}</Text></View>}
          </Pressable>
          <LinearGradient colors={["#e3f0ff", "#bcd8fb"]} style={styles.avatar}>
            <Ionicons name="medical" size={40} color={colors.primary} />
          </LinearGradient>
        </View>
      </View>
      <Pressable ref={askRef} style={({ pressed }) => [styles.search, ...pressFx(pressed)]} onPress={() => router.push("/assistant")} accessibilityRole="search">
        <Ionicons name="search" size={18} color="#6e7891" />
        <Text style={styles.searchText}>Ask about your records…</Text>
        <View style={styles.searchBadge}><Ionicons name="sparkles" size={16} color={colors.primary} /></View>
      </Pressable>
    </>
  );

  const leftCol = (
    <View style={{ gap: 4 }}>
      {header}
      {missing.length > 0 && (
        <Pressable style={({ pressed }) => [styles.nudge, ...pressFx(pressed)]} onPress={() => router.push("/complete-profile")} accessibilityRole="button"
          accessibilityLabel={`Complete your profile, ${PROFILE_FIELDS.length - missing.length} of ${PROFILE_FIELDS.length} done`}>
          <View style={{ flex: 1, gap: 5 }}>
            <Text style={styles.cardTitle}>Complete your profile</Text>
            <View style={styles.nudgeTrack}><View style={[styles.nudgeBar, { width: `${((PROFILE_FIELDS.length - missing.length) / PROFILE_FIELDS.length) * 100}%` }]} /></View>
            <Text style={styles.cardMeta}>{PROFILE_FIELDS.length - missing.length} of {PROFILE_FIELDS.length} done · Add your {missing[0]}</Text>
          </View>
          <Text style={styles.secLink}>Finish ›</Text>
        </Pressable>
      )}
      <View ref={qrRef} collapsable={false}><QrCard onOpen={() => setQrOpen(true)} live={live} png={qrPng} /></View>
      <SectionHead title="Our Services" action={allServices ? "Show less" : "View all"} onPress={() => setAllServices(!allServices)} />
      <View style={styles.services}>
        {services.map((s) => (
          <Pressable key={s.href} ref={s.href === "/upload" ? uploadRef : s.href === "/emergency" ? emergencyRef : undefined} style={({ pressed }) => [styles.svc, ...pressFx(pressed)]} onPress={() => router.push(s.href as any)} accessibilityRole="button" accessibilityLabel={s.label}>
            <View style={[styles.svcIcon, { backgroundColor: s.tint }]}><Ionicons name={s.icon} size={22} color={s.color} /></View>
            <Text style={styles.svcLabel}>{s.label}</Text>
            <Text style={styles.svcSub}>{s.sub}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  const first = pending[0];
  const rightCol = (
    <View style={{ gap: 4 }}>
      <SectionHead title={first ? "Waiting for you" : "Latest record"} action="View all" onPress={() => router.push(first ? "/access" : "/records")} />
      {first ? (
        <Pressable style={({ pressed }) => [styles.card, ...pressFx(pressed)]} onPress={() => router.push("/access")} accessibilityRole="button">
          <View style={styles.docAvatar}><Ionicons name="person" size={24} color={colors.primary} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>{first.doctor_name ?? "A doctor"}</Text>
            {first.doctor_trust && <Muted>{first.doctor_trust.hospital ? `${first.doctor_trust.hospital} · ` : ""}Trust {first.doctor_trust.score}/100</Muted>}
            <Text style={styles.cardMeta}>Wants access · {purposeLabel[first.access_reason ?? ""] ?? first.access_reason}</Text>
          </View>
          <View style={styles.pill}><Text style={styles.pillText}>{pending.length > 1 ? `${pending.length} to review` : "Review"}</Text></View>
        </Pressable>
      ) : latest === undefined ? <SkeletonCard /> : latest ? (
        <Pressable style={({ pressed }) => [styles.card, ...pressFx(pressed)]} onPress={() => router.push("/records")} accessibilityRole="button">
          <View style={[styles.docAvatar, { backgroundColor: "#e8f5e9" }]}><Ionicons name="document-text" size={22} color={colors.ok} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>{latest.record_type}</Text>
            <Muted>{new Date(latest.record_date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</Muted>
            <Text style={styles.cardMeta} numberOfLines={2}>{latest.one_line_summary}</Text>
          </View>
        </Pressable>
      ) : (
        <Pressable style={({ pressed }) => [styles.card, ...pressFx(pressed)]} onPress={() => router.push("/upload")} accessibilityRole="button">
          <View style={styles.docAvatar}><Ionicons name="cloud-upload" size={22} color={colors.primary} /></View>
          <Text style={[styles.cardTitle, { flex: 1 }]}>Upload your first record to get started</Text>
        </Pressable>
      )}

      <SectionHead title="Health Insights" action={fullSnapshot ? "Show less" : "View all"} onPress={() => setFullSnapshot(!fullSnapshot)} />
      {fullSnapshot ? <SummaryCard /> : (
        <Pressable style={({ pressed }) => [styles.card, ...pressFx(pressed)]} onPress={() => setFullSnapshot(true)} accessibilityRole="button">
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.cardTitle}>Your health snapshot</Text>
            {summary === undefined
              ? <View style={{ gap: 6, marginTop: 4 }}><Skeleton w="95%" h={12} /><Skeleton w="70%" h={12} /></View>
              : <Text style={styles.cardMeta} numberOfLines={3}>{summary?.overview ?? "Upload records to build your snapshot."}</Text>}
          </View>
          <LinearGradient colors={["#ffebee", "#ffcdd2"]} style={styles.heart}><Ionicons name="heart" size={34} color="#e53935" /></LinearGradient>
        </Pressable>
      )}
      {insights?.enabled && insights.alerts.map((a) => (
        <View key={a} style={[styles.card, { paddingVertical: 12 }]}>
          <Ionicons name="trending-up" size={18} color={colors.warn} />
          <Text style={{ flex: 1, color: colors.text }}>{a}</Text>
        </View>
      ))}
      {insights && !insights.enabled && (
        <Pressable onPress={() => router.push("/profile")}><Muted>Turn on health pattern alerts in Profile to see trends like “BP values increasing”.</Muted></Pressable>
      )}

      <View style={styles.promise}>
        <View style={ui.row}><Ionicons name="shield-checkmark" size={20} color="#ffca28" /><Text style={styles.promiseTitle}>Your data, your control</Text></View>
        {PROMISES.map((p) => (
          <View key={p.title} style={styles.promiseRow}>
            <Ionicons name={p.icon} size={18} color="#90caf9" />
            <View style={{ flex: 1 }}>
              <Text style={styles.promiseHead}>{p.title}</Text>
              <Text style={styles.promiseText}>{p.text}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View style={ui.screen}>
    <ScrollView style={ui.screen} contentContainerStyle={[ui.content, { paddingTop: insets.top + 12 }]}>
      {wide ? (
        <View style={styles.columns}>
          <FadeIn style={{ flex: 3 }}>{leftCol}</FadeIn>
          <FadeIn delay={80} style={{ flex: 2, paddingTop: 70 }}>{rightCol}</FadeIn>
        </View>
      ) : (
        <><FadeIn>{leftCol}</FadeIn><FadeIn delay={80}>{rightCol}</FadeIn></>
      )}
      <QrSheet visible={qrOpen} onClose={closeQr} qr={qr} setQr={setQr} />
      <NotificationsSheet visible={notifOpen} onClose={() => setNotifOpen(false)} alerts={alerts} pending={pending} />
      <CoachMarks steps={coachSteps} visible={tipsOpen} onClose={closeTips} />
    </ScrollView>
    <AlertBanner alert={banner} onOpen={openNotifications} onDismiss={dismissBanner} top={insets.top} />
    </View>
  );
}

const soft = { shadowColor: "#1f2a44", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 };

const styles = StyleSheet.create({
  topRow: { flexDirection: "row", alignItems: "flex-end", marginTop: 4 },
  hello: { color: colors.muted, fontSize: 15 },
  big: { fontSize: 28, lineHeight: 34, fontWeight: "800", color: colors.text, marginTop: 4 },
  bell: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: "#e53935", borderWidth: 2, borderColor: "#fff", alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  avatar: { width: 84, height: 84, borderRadius: 42, alignItems: "center", justifyContent: "center" },
  search: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, paddingLeft: 14, marginTop: 16, ...soft },
  searchText: { flex: 1, color: "#6e7891", fontSize: 15, paddingVertical: 14 },
  searchBadge: { width: 46, alignSelf: "stretch", alignItems: "center", justifyContent: "center", borderLeftWidth: 1, borderLeftColor: colors.border },
  waiting: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waitingText: { color: colors.primary, fontSize: 15, fontWeight: "600" },
  newCode: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  newCodeText: { color: colors.primary, fontSize: 16, fontWeight: "700" },
  hero: { marginTop: 18, borderRadius: 22, padding: 20, overflow: "hidden" },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  heroBlob: { position: "absolute", right: -40, bottom: -60, width: 180, height: 180, borderRadius: 90, backgroundColor: "rgba(255,255,255,0.13)" },
  heroTitle: { color: "#fff", fontSize: 20, fontWeight: "800" },
  heroText: { color: "#ffffff", fontSize: 15, lineHeight: 20, maxWidth: 240 },
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, marginTop: 8 },
  heroBtnText: { color: colors.primary, fontWeight: "700" },
  heroQr: { width: 96, height: 96, borderRadius: 20, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", ...soft },
  heroQrImg: { width: 84, height: 84 },
  nudge: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, marginTop: 14 },
  nudgeTrack: { height: 6, borderRadius: 3, backgroundColor: "#e3e8f0", overflow: "hidden" },
  nudgeBar: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  secHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 22, marginBottom: 10 },
  secTitle: { fontSize: 18, fontWeight: "800", color: colors.text },
  secLink: { color: colors.primary, fontWeight: "600" },
  services: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  svc: { width: "22%", flexGrow: 1, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, paddingVertical: 12, paddingHorizontal: 4, alignItems: "center", gap: 6, ...soft },
  svcIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  svcLabel: { fontWeight: "700", color: colors.text, fontSize: 13 },
  svcSub: { color: colors.muted, fontSize: 12, textAlign: "center" },
  card: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 16, marginBottom: 8, ...soft },
  docAvatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  cardMeta: { color: colors.muted, fontSize: 13, marginTop: 2, lineHeight: 18 },
  pill: { backgroundColor: "#fff3e0", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { color: "#e65100", fontSize: 12, fontWeight: "700" },
  heart: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  promise: { backgroundColor: "#1f2a44", borderRadius: 18, padding: 18, gap: 12, marginTop: 14 },
  promiseTitle: { color: "#fff", fontWeight: "700", fontSize: 16 },
  promiseRow: { flexDirection: "row", gap: 12 },
  promiseHead: { color: "#fff", fontWeight: "700" },
  promiseText: { color: "#b0bec5", fontSize: 12, lineHeight: 17 },
  columns: { flexDirection: "row", gap: 24, alignItems: "flex-start" },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)" },
  sheet: { backgroundColor: "#fff", borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 22, paddingBottom: 34, alignItems: "center", gap: 8, width: "100%", maxWidth: 520, alignSelf: "center" },
  grabber: { width: 44, height: 5, borderRadius: 3, backgroundColor: "#dfe6f0", marginBottom: 6 },
  sheetTitle: { fontSize: 19, fontWeight: "800", color: colors.text },
  qrFrame: { width: 236, height: 236, borderRadius: 18, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", marginTop: 8, padding: 8 },
  qrImg: { width: 220, height: 220 },
  timer: { color: colors.muted, fontWeight: "600" },
  done: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, alignSelf: "stretch", alignItems: "center", marginTop: 10 },
  doneText: { color: "#fff", fontWeight: "700", fontSize: 16 },
});
