import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/lib/theme";
import { Group, Row, pressFx } from "./ui";

export type Dictation = {
  kind?: string;
  transcript?: string;
  medicines?: { name: string; dose?: string; frequency?: string; duration?: string; notes?: string }[];
  advice?: string[];
  follow_up?: string;
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const join = (...xs: (string | undefined)[]) => xs.map((x) => x?.trim()).filter(Boolean).join(" · ");

/** A doctor's voice note as the patient sees it: the recording, what was said, and what it means for them. */
export default function VoiceNote({ note, audioUrl, date }: { note: Dictation; audioUrl: string | null; date: string }) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const web = Platform.OS === "web";

  // stop the recording when the sheet closes
  useEffect(() => () => { player.current?.pause(); player.current = null; }, [audioUrl]);

  const toggle = () => {
    if (!audioUrl) return;
    // shortcut: native opens the recording in the browser; add expo-audio if the native app needs inline playback
    if (!web) { WebBrowser.openBrowserAsync(audioUrl); return; }
    if (!player.current) {
      const a = new Audio(audioUrl);
      a.ontimeupdate = () => setT(a.currentTime);
      a.onloadedmetadata = () => { if (Number.isFinite(a.duration)) setDur(a.duration); };
      a.onplay = () => setPlaying(true);
      a.onpause = () => setPlaying(false);
      a.onended = () => { setPlaying(false); setT(a.duration || 0); };
      player.current = a;
    }
    if (playing) player.current.pause();
    else {
      if (player.current.ended) player.current.currentTime = 0;
      player.current.play().catch(() => setPlaying(false));
    }
  };

  const words = (note.transcript ?? "").trim().split(/\s+/).filter(Boolean);
  const started = t > 0 && dur > 0;
  const spoken = started ? Math.round(words.length * Math.min(1, t / dur)) : words.length;
  const meds = note.medicines ?? [];
  const advice = note.advice ?? [];
  const day = new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });

  return (
    <View style={{ gap: 14 }}>
      {audioUrl && (
        <View style={styles.player}>
          <View style={styles.playerTop}>
            <Pressable onPress={toggle} style={({ pressed }) => [styles.play, ...pressFx(pressed)]} accessibilityRole="button"
              accessibilityLabel={playing ? "Pause voice note" : "Play voice note"}>
              <Ionicons name={playing ? "pause" : "play"} size={20} color="#fff" style={!playing && { marginLeft: 2 }} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={styles.playerTitle}>Your doctor's voice note</Text>
              <Text style={styles.playerSub}>{day}{dur > 0 ? ` · ${clock(t)} of ${clock(dur)}` : ""}</Text>
            </View>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { transform: [{ scaleX: dur > 0 ? Math.min(1, t / dur) : 0 }] }]} />
          </View>
        </View>
      )}

      {words.length > 0 && (
        <Group label="What your doctor said">
          <Text style={styles.transcript} accessibilityLabel={note.transcript}>
            <Text>{words.slice(0, spoken).join(" ")}</Text>
            {spoken < words.length && <Text style={{ color: colors.muted + "99" }}>{" " + words.slice(spoken).join(" ")}</Text>}
          </Text>
        </Group>
      )}

      {meds.length > 0 && (
        <Group label="Medicines">
          {meds.map((m, i) => (
            <Row key={m.name + i} title={join(m.name, m.dose)} subtitle={join(m.frequency, m.duration, m.notes) || null} last={i === meds.length - 1}
              left={<Ionicons name="medical" size={18} color={colors.primary} />} />
          ))}
        </Group>
      )}

      {advice.length > 0 && (
        <Group label="Advice">
          {advice.map((a, i) => (
            <Row key={a + i} title={a} last={i === advice.length - 1} left={<Ionicons name="checkmark-circle-outline" size={18} color={colors.ok} />} />
          ))}
        </Group>
      )}

      {!!note.follow_up?.trim() && (
        <Group>
          <Row title="Follow-up" subtitle={note.follow_up} last left={<Ionicons name="calendar-outline" size={18} color={colors.warn} />} />
        </Group>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  player: { backgroundColor: colors.primarySoft, borderRadius: 16, padding: 14, gap: 12 },
  playerTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  play: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  playerTitle: { fontSize: 15, fontWeight: "700", color: colors.primary },
  playerSub: { fontSize: 13, color: colors.muted, marginTop: 2, fontVariant: ["tabular-nums"] },
  track: { height: 4, borderRadius: 2, backgroundColor: "#c9dbfb", overflow: "hidden" },
  fill: { height: 4, width: "100%", backgroundColor: colors.primary, transformOrigin: "left" },
  transcript: { backgroundColor: colors.card, borderRadius: 14, padding: 14, fontSize: 15, lineHeight: 23, color: colors.text },
});
