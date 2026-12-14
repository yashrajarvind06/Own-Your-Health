import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { ChevronDown, Eye, FileMinus, FilePlus, KeyRound, LogOut, QrCode, Search, ShieldAlert, ShieldCheck, ShieldX, Siren, Upload, type LucideIcon } from "lucide-react";

interface AuditLog {
  id: number;
  timestamp: string;
  patient_id: number;
  patient_name?: string;
  event_type: string;
  access_mode: string;
  metadata: string;
}
type Active = { patient_id: number; remaining_seconds: number };
type Entry = AuditLog & { text: string; icon: LucideIcon; tone: string; count: number; until?: string; seen?: string[] };
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const seenWhat = (l: AuditLog) => (l.event_type === "VIEW_REPORTS" ? "records" : field(l.metadata, "What") || "details");

const field = (meta: string, key: string) => meta?.match(new RegExp(`${key}: ([^,;]+)`))?.[1]?.trim();
const records = (meta: string) => field(meta, "Records")?.split(" / ").filter(Boolean) ?? [];
const purpose = (meta: string) => {
  const code = field(meta, "ReasonCode")?.split(" ")[0];
  return code ? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, " ") : "";
};
const first = (name: string) => name.split(" ")[0];

/** One plain sentence per audit event, from the doctor's point of view. */
function describe(l: AuditLog): Pick<Entry, "text" | "icon" | "tone"> {
  const p = first(l.patient_name || "The patient");
  const m = l.metadata || "";
  const names = records(m);
  switch (l.event_type) {
    case "ACCESS_REQUESTED": return { text: `You asked for access${purpose(m) ? ` · ${purpose(m)}` : ""}`, icon: KeyRound, tone: "text-slate-600 bg-slate-100" };
    case "ACCESS_APPROVED": return { text: `${p} allowed access${m.match(/Duration: (\w+)/) ? ` for ${m.match(/Duration: (\w+)/)![1]}` : ""}`, icon: ShieldCheck, tone: "text-emerald-700 bg-emerald-50" };
    case "ACCESS_DENIED": return { text: `${p} declined your request`, icon: ShieldX, tone: "text-red-700 bg-red-50" };
    case "ACCESS_REVOKED": return { text: field(m, "Role") === "patient" ? `${p} ended your access` : "You ended the session", icon: LogOut, tone: "text-red-700 bg-red-50" };
    case "REPORT_ACCESS_GRANTED": {
      const n = names.length || Number(m.match(/Granted (\d+) reports/)?.[1]);
      return { text: names.length ? `${p} shared ${names.join(", ")}` : `${p} shared ${n ? `${n} record${n > 1 ? "s" : ""}` : "records"}`, icon: FilePlus, tone: "text-blue-700 bg-blue-50" };
    }
    case "REPORT_ACCESS_REVOKED": return { text: `${p} stopped sharing ${names[0] ?? "a record"}`, icon: FileMinus, tone: "text-red-700 bg-red-50" };
    case "REPORT_ACCESS_REQUESTED": return { text: "You asked to see a locked record", icon: KeyRound, tone: "text-slate-600 bg-slate-100" };
    case "REPORT_ACCESS_APPROVED": return { text: `${p} unlocked a record you asked for`, icon: FilePlus, tone: "text-blue-700 bg-blue-50" };
    case "REPORT_ACCESS_DENIED": return { text: `${p} kept a record locked`, icon: ShieldX, tone: "text-red-700 bg-red-50" };
    case "VIEW_REPORTS": {
      const n = Number(field(m, "Count"));
      return { text: `You opened ${n ? `${n} record${n > 1 ? "s" : ""}` : "records"}`, icon: Eye, tone: "text-amber-700 bg-amber-50" };
    }
    case "DOCTOR_ACCESS": return { text: `You viewed ${field(m, "What") || "details"}`, icon: Eye, tone: "text-amber-700 bg-amber-50" };
    case "QR_VALIDATED": return { text: `You scanned ${p}'s QR code`, icon: QrCode, tone: "text-slate-600 bg-slate-100" };
    case "EMERGENCY_OVERRIDE": return { text: "Emergency access", icon: Siren, tone: "text-red-700 bg-red-50" };
    case "VIEW_EMERGENCY_PROFILE": return { text: "You viewed the emergency profile", icon: Siren, tone: "text-red-700 bg-red-50" };
    default:
      if (/UPLOAD|DICTAT|NOTE/.test(l.event_type)) return { text: "You added a record", icon: Upload, tone: "text-blue-700 bg-blue-50" };
      return { text: l.event_type.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()), icon: ShieldAlert, tone: "text-slate-600 bg-slate-100" };
  }
}

const utc = (iso: string) => new Date(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
const time = (iso: string) => utc(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const day = (iso: string) => {
  const d = utc(iso);
  const days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};
const left = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h left` : `${Math.max(1, Math.floor(s / 60))} min left`);
const initials = (n: string) => n.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

type Card = { id: number; name: string; entries: Entry[]; status: { label: string; cls: string }; line: string; emergency: boolean; latest: string };

/** The doctor's audit trail: one card per patient, the full timeline on click. Patients see the same trail. */
export default function DoctorAccessHistory() {
  const [logs, setLogs] = useState<AuditLog[] | null>(null);
  const [active, setActive] = useState<Active[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "emergency">("all");
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    api("/logs/doctor/logs").then((r) => setLogs(Array.isArray(r) ? r : [])).catch((e) => { setError(e.message); setLogs([]); });
    api("/access/sessions/active").then((r) => setActive(Array.isArray(r) ? r : [])).catch(() => {});
  }, []);

  const cards = useMemo(() => {
    const byPatient = new Map<number, AuditLog[]>();
    for (const l of logs ?? []) if (l.patient_id) byPatient.set(l.patient_id, [...(byPatient.get(l.patient_id) ?? []), l]);
    const out: Card[] = [];
    byPatient.forEach((rows, id) => {
      const asc = [...rows].sort((a, b) => utc(a.timestamp).getTime() - utc(b.timestamp).getTime());
      // Views of the same data a few minutes apart read as one line, not a dozen
      const entries: Entry[] = [];
      for (const l of asc) {
        const prev = entries[entries.length - 1];
        const viewing = l.event_type === "DOCTOR_ACCESS" || l.event_type === "VIEW_REPORTS";
        if (prev && viewing && (prev.event_type === "DOCTOR_ACCESS" || prev.event_type === "VIEW_REPORTS")
          && utc(l.timestamp).getTime() - utc(prev.until ?? prev.timestamp).getTime() < 5 * 60000) {
          prev.count += 1;
          prev.until = l.timestamp;
          if (!prev.seen!.includes(seenWhat(l))) prev.seen!.push(seenWhat(l));
          prev.text = `You viewed ${list(prev.seen!)}`;
          continue;
        }
        entries.push({ ...l, ...describe(l), count: 1, seen: viewing ? [seenWhat(l)] : undefined });
      }
      const name = asc[asc.length - 1].patient_name || `Patient ${id}`;
      const live = active.find((a) => a.patient_id === id);
      const lastEnd = [...asc].reverse().find((l) => l.event_type === "ACCESS_REVOKED");
      const lastAllow = [...asc].reverse().find((l) => l.event_type === "ACCESS_APPROVED");
      const status = live ? { label: `Active · ${left(live.remaining_seconds)}`, cls: "bg-emerald-50 text-emerald-700" }
        : lastEnd && (!lastAllow || utc(lastEnd.timestamp) > utc(lastAllow.timestamp))
          ? (field(lastEnd.metadata, "Role") === "patient" ? { label: "Ended by patient", cls: "bg-red-50 text-red-700" } : { label: "Ended by you", cls: "bg-slate-100 text-slate-600" })
          : lastAllow ? { label: "Ended · time ran out", cls: "bg-slate-100 text-slate-600" } : { label: "Not approved", cls: "bg-amber-50 text-amber-800" };
      const shared = asc.filter((l) => l.event_type === "REPORT_ACCESS_GRANTED").reduce((n, l) => n + (records(l.metadata).length || Number(l.metadata.match(/Granted (\d+) reports/)?.[1]) || 0), 0);
      const stopped = asc.filter((l) => l.event_type === "REPORT_ACCESS_REVOKED").length;
      const opens = asc.filter((l) => l.event_type === "VIEW_REPORTS").length;
      const why = purpose([...asc].reverse().find((l) => l.event_type === "ACCESS_REQUESTED")?.metadata ?? "");
      const latest = asc[asc.length - 1].timestamp;
      const line = [`${day(latest)} ${time(latest)}`, why, `${shared} shared`, stopped && `${stopped} stopped`, opens ? `you opened records ${opens}×` : "records not opened"].filter(Boolean).join(" · ");
      out.push({ id, name, entries, status, line, latest, emergency: asc.some((l) => /EMERGENCY/i.test(l.access_mode || l.event_type)) });
    });
    return out.sort((a, b) => utc(b.latest).getTime() - utc(a.latest).getTime());
  }, [logs, active]);

  const shown = cards.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase())
    && (filter === "all" || (filter === "active" ? c.status.label.startsWith("Active") : c.emergency)));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-medium tracking-[-0.03em]">Access log</h1>
        <p className="mt-1 text-[15px] text-slate-600">One card per patient. Each patient sees exactly this trail in their app.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patients" aria-label="Search patients"
            className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-[15px] focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/30" />
        </label>
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="group" aria-label="Filter">
          {(["all", "active", "emergency"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setFilter(m)} aria-pressed={filter === m}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-sm font-semibold capitalize transition-colors ${filter === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{m}</button>
          ))}
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">Couldn't load your access log: {error}</div>}

      {logs === null ? (
        <div className="space-y-3" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-200/70" />)}</div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">{cards.length ? "No patients match." : "No activity yet. Scanning a patient's QR starts the trail."}</div>
      ) : shown.map((c) => {
        const isOpen = open === c.id;
        return (
          <section key={c.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setOpen(isOpen ? null : c.id)} aria-expanded={isOpen}
              className="flex w-full cursor-pointer items-center gap-4 p-4 text-left transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-semibold ${c.status.label.startsWith("Active") ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"}`}>{initials(c.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2"><span className="text-lg font-semibold">{c.name}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c.status.cls}`}>{c.status.label}</span></span>
                <span className="block truncate text-sm text-slate-500">{c.line}</span>
              </span>
              <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {isOpen && (
              <ol className="border-t border-slate-100 px-5 py-2">
                {c.entries.map((e, i) => {
                  const Icon = e.icon;
                  const stamp = e.until && day(e.until) === day(e.timestamp) && time(e.until) !== time(e.timestamp) ? `${time(e.timestamp)} – ${time(e.until)}` : time(e.timestamp);
                  return (
                    <li key={e.id} className="relative flex gap-4 py-2.5">
                      {i < c.entries.length - 1 && <span className="absolute left-[15px] top-11 bottom-0 w-0.5 bg-slate-200" aria-hidden />}
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${e.tone}`}><Icon className="h-4 w-4" aria-hidden /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-medium text-slate-900">{e.text}</p>
                        <p className="text-sm text-slate-500">
                          {day(e.timestamp)}, {stamp}{e.count > 1 && ` · ${e.count} times`}
                          {/EMERGENCY/i.test(e.access_mode) && <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">Emergency</span>}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
