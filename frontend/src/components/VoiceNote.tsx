import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { api, fileUrl } from "../api";

type Med = { name: string; dose?: string; frequency?: string; duration?: string; notes?: string };
export type Dictation = { kind?: string; transcript?: string; medicines?: Med[]; advice?: string[]; follow_up?: string };

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Where in the transcript an item is first spoken, found by its longest word (the most telling one).
 *  Not found = shown at the end. */
function mention(text: string, phrase: string) {
  const word = phrase.toLowerCase().split(/[^a-z]+/).reduce((a, w) => (w.length > a.length ? w : a), "") || phrase.toLowerCase();
  const at = text.indexOf(word);
  return at < 0 ? Infinity : at;
}

/** A saved voice note: its recording, and the note as it was understood.
 *  Replay plays the recording and fills the note in step with it.
 *  shortcut: Gemini gives no word timings, so words are paced evenly over the recording. */
export default function VoiceNote({ reportId, note, hasAudio, canPlay }: { reportId: number; note: Dictation; hasAudio: boolean; canPlay: boolean }) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [replay, setReplay] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const transcript = (note.transcript || "").trim();
  const lower = transcript.toLowerCase();
  const words = transcript.split(/\s+/).filter(Boolean);
  const meds = note.medicines ?? [];
  const advice = (note.advice ?? []).filter(Boolean);

  // Reset when another record is opened
  useEffect(() => { setUrl(null); setPlaying(false); setT(0); setDur(0); setReplay(false); setError(null); }, [reportId]);

  // Smooth clock while playing; timeupdate alone ticks only ~4 times a second
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => { if (player.current) setT(player.current.currentTime); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  async function load() {
    if (url) return url;
    // Same access check, and the same entry in the patient's trail, as opening the file
    const res = await api("/reports/access", { method: "POST", body: JSON.stringify({ report_ids: [reportId] }) });
    const src = res?.[0]?.audio_url;
    if (!src) throw new Error("no audio");
    const full = fileUrl(src);
    setUrl(full);
    return full;
  }

  async function play(fromStart: boolean) {
    setError(null);
    try {
      const src = await load();
      const a = player.current!;
      if (a.src !== src) a.src = src;
      if (fromStart) { a.currentTime = 0; setT(0); setReplay(true); }
      await a.play();
    } catch {
      setError("Couldn't play the recording. Your access may have ended.");
    }
  }

  const toggle = () => (playing ? player.current?.pause() : play(false));
  const shown = replay ? (dur ? Math.min(1, t / dur) : 0) : 1;
  const spoken = words.slice(0, Math.round(words.length * shown)).join(" ");
  const reached = replay ? (shown >= 1 ? Infinity : spoken.length) : Infinity;
  const heard = (phrase: string) => !replay || shown >= 1 || mention(lower, phrase) <= reached;
  const fill = "motion-safe:animate-fill";
  const filled = (meds.filter((m) => heard(m.name)).length) + advice.filter(heard).length + (note.follow_up && heard(note.follow_up) ? 1 : 0);
  const root = useRef<HTMLDivElement | null>(null);

  // During a replay, keep the newest filled field in view
  useEffect(() => {
    if (!replay) return;
    const items = root.current?.querySelectorAll("[data-fill]");
    items?.[items.length - 1]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [filled, replay]);

  return (
    <div ref={root} className="space-y-3">
      {hasAudio && (
        <div className="rounded-2xl bg-slate-900 p-3 text-white">
          <audio ref={player} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
            onEnded={() => { setPlaying(false); setT(dur); }} onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} />
          <div className="flex items-center gap-3">
            <button type="button" onClick={toggle} disabled={!canPlay} aria-label={playing ? "Pause recording" : "Play recording"}
              className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white text-slate-900 transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400">
              {playing ? <Pause size={18} /> : <Play size={18} className="translate-x-px" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden>
                <div className="h-full rounded-full bg-blue-400" style={{ width: `${dur ? (t / dur) * 100 : 0}%` }} />
              </div>
              <div className="mt-1.5 flex justify-between text-xs tabular-nums text-slate-300">
                <span>{fmt(t)}</span><span>{dur ? fmt(dur) : "Voice note"}</span>
              </div>
            </div>
            <button type="button" onClick={() => play(true)} disabled={!canPlay}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3 py-2 text-sm font-semibold transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400">
              <RotateCcw size={14} />Replay
            </button>
          </div>
          {!canPlay && <p className="mt-2 text-xs text-slate-300">The recording plays while this record is shared with you.</p>}
          {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
        </div>
      )}

      {replay && transcript && (
        <div className="rounded-xl bg-slate-50 p-3" aria-live="polite">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{shown >= 1 ? "Transcript" : "Listening…"}</div>
          <p className="mt-1 text-slate-800">{spoken}{shown < 1 && <span className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 animate-pulse bg-blue-600" />}</p>
        </div>
      )}

      {meds.some((m) => heard(m.name)) && (
        <section>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Medicines</h4>
          <ul className="mt-1.5 space-y-1.5">
            {meds.filter((m) => heard(m.name)).map((m) => (
              <li key={m.name} data-fill className={`rounded-xl bg-slate-50 px-3 py-2 ${fill}`}>
                <div className="font-semibold text-slate-900">{m.name}</div>
                <div className="text-slate-700">{[m.dose, m.frequency, m.duration].filter(Boolean).join(" · ")}</div>
                {m.notes && <div className="text-xs text-slate-500">{m.notes}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {advice.some(heard) && (
        <section>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Advice</h4>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-slate-800">
            {advice.filter(heard).map((a) => <li key={a} data-fill className={fill}>{a}</li>)}
          </ul>
        </section>
      )}
      {note.follow_up && heard(note.follow_up) && (
        <section data-fill className={fill}>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Follow-up</h4>
          <p className="mt-1 text-slate-800">{note.follow_up}</p>
        </section>
      )}
      {!replay && transcript && (
        <details className="rounded-xl bg-slate-50 px-3 py-2">
          <summary className="cursor-pointer font-semibold text-slate-700">Transcript</summary>
          <p className="mt-1 text-slate-700">{transcript}</p>
        </details>
      )}
    </div>
  );
}
