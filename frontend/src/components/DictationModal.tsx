import { useEffect, useRef, useState } from "react";
import { FileText, Mic, Plus, Square, Trash2 } from "lucide-react";
import { apiForm } from "../api";
import { Button } from "./ui/Button";

type Med = { name: string; dose: string; frequency: string; duration: string; notes: string };
type Note = { transcript: string; medicines: Med[]; advice: string[]; follow_up: string };
type Kind = "prescription" | "advice";

const MAX_SECONDS = 300;
const EMPTY_MED: Med = { name: "", dose: "", frequency: "", duration: "", notes: "" };

/** Records the microphone as 16 kHz mono WAV: every browser can make it and Gemini reads it. */
async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  // shortcut: ScriptProcessorNode is deprecated but works everywhere without a separate worklet file; move to AudioWorklet if browsers drop it
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  source.connect(node);
  node.connect(ctx.destination);

  const release = () => { node.disconnect(); source.disconnect(); stream.getTracks().forEach((t) => t.stop()); ctx.close(); };
  const stop = () => {
    release();
    return toWav(chunks, ctx.sampleRate, 16000);
  };
  return { stop, cancel: release };
}

function toWav(chunks: Float32Array[], fromRate: number, toRate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const input = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { input.set(c, at); at += c.length; }
  const ratio = fromRate / toRate;
  const length = Math.floor(total / ratio);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + length * 2, true); text(8, "WAVE"); text(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, toRate, true); view.setUint32(28, toRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    // average the samples that fold into this one (a simple low-pass before downsampling)
    const start = Math.floor(i * ratio), end = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const s = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const field = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/30";

export default function DictationModal({ patientId, patientName, onClose, onSaved }: {
  patientId: number; patientName: string; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [kind, setKind] = useState<Kind>("prescription");
  const [stage, setStage] = useState<"idle" | "recording" | "transcribing" | "review">("idle");
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState<Note>({ transcript: "", medicines: [], advice: [], follow_up: "" });
  const [adviceText, setAdviceText] = useState("");
  const [recordDate, setRecordDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const recorder = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const audio = useRef<Blob | null>(null); // saved with the note so it can be played back

  useEffect(() => () => recorder.current?.cancel(), []);
  useEffect(() => {
    if (stage !== "recording") return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [stage]);
  useEffect(() => { if (stage === "recording" && seconds >= MAX_SECONDS) stop(); }, [seconds, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  async function record() {
    setError(null);
    try {
      recorder.current = await startRecording();
      setSeconds(0);
      setStage("recording");
    } catch {
      setError("Couldn't use the microphone. Allow microphone access in the browser, or type the note instead.");
    }
  }

  async function stop() {
    const wav = recorder.current?.stop();
    recorder.current = null;
    if (!wav) return;
    audio.current = wav;
    setStage("transcribing");
    try {
      const form = new FormData();
      form.append("patient_id", String(patientId));
      form.append("audio", wav, "dictation.wav");
      let result: Note;
      try {
        result = (await apiForm("/reports/dictation/transcribe", form)) as Note;
      } catch {
        // Transcription is down (e.g. the AI is busy): keep the recording and let the doctor fill the note in
        setNote({ transcript: "", medicines: kind === "prescription" ? [{ ...EMPTY_MED }] : [], advice: [], follow_up: "" });
        setAdviceText("");
        setError("Couldn't transcribe right now. Your recording is kept: fill in the note and it's saved with it.");
        setStage("review");
        return;
      }
      if (!result.transcript) throw new Error("No speech was heard. Try again closer to the microphone.");
      const meds = result.medicines.map((m) => ({ ...EMPTY_MED, ...m }));
      setNote({ ...result, medicines: meds });
      setAdviceText(result.advice.join("\n"));
      if (!meds.length && result.advice.length) setKind("advice");
      setStage("review");
    } catch (e: any) {
      setError(e.message || "Couldn't transcribe the recording.");
      setStage("idle");
    }
  }

  function typeInstead() {
    audio.current = null;
    setNote({ transcript: "", medicines: kind === "prescription" ? [{ ...EMPTY_MED }] : [], advice: [], follow_up: "" });
    setAdviceText("");
    setError(null);
    setStage("review");
  }

  const setMed = (i: number, key: keyof Med, value: string) =>
    setNote((n) => ({ ...n, medicines: n.medicines.map((m, j) => (j === i ? { ...m, [key]: value } : m)) }));

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("note", JSON.stringify({
        patient_id: patientId, kind, record_date: recordDate, transcript: note.transcript,
        medicines: note.medicines.filter((m) => m.name.trim()),
        advice: adviceText.split("\n"), follow_up: note.follow_up,
      }));
      if (audio.current) form.append("audio", audio.current, "voice-note.wav");
      await apiForm("/reports/dictation/save", form);
      onSaved(kind === "prescription" ? "Prescription saved to the patient's records." : "Advice saved to the patient's records.");
    } catch (e: any) {
      setError(e.message || "Couldn't save the note.");
    } finally {
      setSaving(false);
    }
  }

  const busy = stage === "recording" || stage === "transcribing";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-labelledby="dictation-title"
      onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <button type="button" className="rounded px-1 text-blue-600 hover:underline disabled:opacity-40" onClick={onClose} disabled={busy}>Cancel</button>
          <h2 id="dictation-title" className="font-semibold">Record a note for {patientName}</h2>
          <span className="w-12" />
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div className="inline-flex rounded-lg bg-slate-100 p-1" role="radiogroup" aria-label="Kind of note">
            {([["prescription", "Prescription"], ["advice", "Advice & tips"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} disabled={busy}
                className={`cursor-pointer rounded-md px-4 py-1.5 text-sm font-semibold transition-colors ${kind === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
                {label}
              </button>
            ))}
          </div>

          {stage !== "review" && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
              {stage === "recording" ? (
                <>
                  <span className="flex items-center gap-2 text-lg font-semibold tabular-nums text-red-700" aria-live="polite">
                    <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" aria-hidden />Recording {fmt(seconds)}
                  </span>
                  <p className="text-sm text-slate-600">Speak the medicines with dose, timing and duration, then any advice and follow-up. Stops by itself at 5 minutes.</p>
                  <Button className="h-11 bg-red-600 hover:bg-red-700" onClick={stop}><Square className="mr-2 h-4 w-4" aria-hidden />Stop and transcribe</Button>
                </>
              ) : stage === "transcribing" ? (
                <p className="text-[15px] font-semibold text-slate-700" aria-live="polite">Transcribing your note…</p>
              ) : (
                <>
                  <p className="max-w-md text-[15px] text-slate-600">
                    {kind === "prescription" ? "Dictate the prescription. It is turned into text you can check before saving." : "Dictate advice or tips for the patient. You can edit the text before saving."}
                  </p>
                  <Button className="h-11" onClick={record}><Mic className="mr-2 h-4 w-4" aria-hidden />Start recording</Button>
                  <button type="button" onClick={typeInstead} className="text-sm font-semibold text-blue-700 hover:underline">Type it instead</button>
                </>
              )}
            </div>
          )}

          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

          {stage === "review" && (
            <>
              {(note.transcript || audio.current) && (
                <label className="block rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="text-sm font-semibold text-slate-700"><FileText className="mr-1.5 inline h-4 w-4" aria-hidden />Transcript</span>
                  <textarea value={note.transcript} onChange={(e) => setNote((n) => ({ ...n, transcript: e.target.value }))} rows={3}
                    placeholder="What was said, as text. Shown when the note is replayed."
                    className={`${field} mt-2 resize-y`} />
                </label>
              )}

              {kind === "prescription" && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">Medicines</h3>
                  {note.medicines.map((m, i) => (
                    <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[2fr_1fr_1.5fr_1fr_auto]">
                      <input className={`${field} col-span-2 sm:col-span-1`} value={m.name} onChange={(e) => setMed(i, "name", e.target.value)} placeholder="Medicine" aria-label={`Medicine ${i + 1} name`} />
                      <input className={field} value={m.dose} onChange={(e) => setMed(i, "dose", e.target.value)} placeholder="Dose" aria-label={`Medicine ${i + 1} dose`} />
                      <input className={field} value={m.frequency} onChange={(e) => setMed(i, "frequency", e.target.value)} placeholder="How often" aria-label={`Medicine ${i + 1} frequency`} />
                      <input className={field} value={m.duration} onChange={(e) => setMed(i, "duration", e.target.value)} placeholder="For how long" aria-label={`Medicine ${i + 1} duration`} />
                      <button type="button" onClick={() => setNote((n) => ({ ...n, medicines: n.medicines.filter((_, j) => j !== i) }))}
                        aria-label={`Remove medicine ${i + 1}`} className="cursor-pointer justify-self-end rounded-lg p-2.5 text-slate-500 hover:bg-red-50 hover:text-red-700">
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <input className={`${field} col-span-2 sm:col-span-5`} value={m.notes} onChange={(e) => setMed(i, "notes", e.target.value)} placeholder="Notes, e.g. after food" aria-label={`Medicine ${i + 1} notes`} />
                    </div>
                  ))}
                  <button type="button" onClick={() => setNote((n) => ({ ...n, medicines: [...n.medicines, { ...EMPTY_MED }] }))}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
                    <Plus className="h-4 w-4" aria-hidden />Add medicine
                  </button>
                </section>
              )}

              <label className="block">
                <span className="text-sm font-semibold uppercase tracking-wider text-slate-500">Advice and tips</span>
                <textarea className={`${field} mt-1.5 min-h-24`} value={adviceText} onChange={(e) => setAdviceText(e.target.value)} placeholder="One point per line" />
              </label>
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <label className="block">
                  <span className="text-sm font-semibold uppercase tracking-wider text-slate-500">Follow-up</span>
                  <input className={`${field} mt-1.5`} value={note.follow_up} onChange={(e) => setNote((n) => ({ ...n, follow_up: e.target.value }))} placeholder="e.g. Review after 1 week" />
                </label>
                <label className="block">
                  <span className="text-sm font-semibold uppercase tracking-wider text-slate-500">Date</span>
                  <input type="date" className={`${field} mt-1.5`} value={recordDate} onChange={(e) => setRecordDate(e.target.value)} />
                </label>
              </div>
            </>
          )}
        </div>

        {stage === "review" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-4">
            <button type="button" onClick={() => { setStage("idle"); setError(null); }} className="text-sm font-semibold text-blue-700 hover:underline">Record again</button>
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-500">Saved as a doctor-verified record</span>
              <Button onClick={save} isLoading={saving}>Save to records</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
