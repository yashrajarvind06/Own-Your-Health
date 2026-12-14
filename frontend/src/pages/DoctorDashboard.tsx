import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Html5QrcodeScanner } from "html5-qrcode";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, BadgeCheck, Clock3, EyeOff, Inbox, LogOut, Mic, QrCode, ScanLine, ScrollText, Search, ShieldCheck, Upload, UserRound, Users } from "lucide-react";
import DictationModal from "../components/DictationModal";
import { useAuth } from "../context/AuthContext";
import { api, apiForm } from "../api";
import DoctorNotifications from "../components/DoctorNotifications";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import DoctorReportList from "../components/DoctorReportList";
import { SharedHistoryPanel } from "../components/DoctorRecordTools";
import { ACCESS_PURPOSES } from "../purposes";
import TrustPanel from "../components/TrustPanel";
import DoctorAccessHistory from "./DoctorAccessHistory";
import ProfilePage from "./ProfilePage";
import { LogoMark, Wordmark } from "../components/OwnYourHealthLogo";

type ActiveSession = {
  patient_id: number;
  patient_name: string;
  expires_at: string;
  remaining_seconds: number;
  access_mode: string;
  total_seconds?: number;
  purpose?: string | null;
  shared_count?: number;
  newest_shared?: string | null;
};

type PatientHistoryRow = {
  patient_id: number;
  patient_name: string;
  last_accessed_at?: string | null;
  is_active: boolean;
};

type Outgoing = { id: number; patient_id: number; patient_name: string; access_reason: string | null };
type Summary = { age: number | null; gender: string | null; blood_group: string | null; abha_number: string | null;
  allergies: string[]; chronic_conditions: string[]; current_medications: string[]; latest_vitals: string[] };
type View = "patients" | "requests" | "trust" | "logs" | "profile";
const VIEWS: View[] = ["patients", "requests", "trust", "logs", "profile"];

const purposeLabel = (code: string | null) => ACCESS_PURPOSES.find((p) => p.code === code)?.label ?? "Access";

type Toast = { message: string; tone: "success" | "error" } | null;

// api() throws the raw response body; show FastAPI's "detail" message when there is one
function errorText(error: any, fallback: string) {
  try { return JSON.parse(error.message).detail || fallback; } catch { return error?.message || fallback; }
}

function fmtRemaining(seconds?: number | null) {
  if (!seconds || seconds <= 0) return "Expired";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, "0")}s left` : `${secs}s left`;
}

function fmtDate(value?: string | null) {
  return value ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Unknown";
}

export default function DoctorDashboard() {
  const { user, refreshUser, logout } = useAuth();
  const [searchParams] = useSearchParams();
  const isVerifiedDoctor = Boolean(user?.verified);

  const [toast, setToast] = useState<Toast>(null);
  const [scanning, setScanning] = useState(false);
  const [validating, setValidating] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
  const [historyPatients, setHistoryPatients] = useState<PatientHistoryRow[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [hprInput, setHprInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [reportsVersion, setReportsVersion] = useState(0); // bump to reload the report list
  const [purpose, setPurpose] = useState("TREATMENT");
  const [recordTypes, setRecordTypes] = useState<string[]>([]);
  const [uploadType, setUploadType] = useState("");
  const [uploadDate, setUploadDate] = useState(new Date().toISOString().slice(0, 10));
  const [uploadPatient, setUploadPatient] = useState<{ patient_id: number; patient_name: string } | null>(null);
  const [doctorReportName, setDoctorReportName] = useState("");
  const [doctorReportFile, setDoctorReportFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  // ?view=logs|profile opens a section directly (the old /doctor/logs and /profile links land here)
  const [view, setView] = useState<View>(() => VIEWS.find((v) => v === searchParams.get("view")) ?? "patients");
  const [detailTab, setDetailTab] = useState<"timeline" | "history">("timeline");
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [incomingCount, setIncomingCount] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [pastPatient, setPastPatient] = useState<PatientHistoryRow | null>(null);
  const [dictationFor, setDictationFor] = useState<{ patient_id: number; patient_name: string } | null>(null);
  const [allPast, setAllPast] = useState(false);

  const selectedSession = useMemo(
    () => activeSessions.find((row) => row.patient_id === selectedPatientId) ?? null,
    [activeSessions, selectedPatientId]
  );
  const sessionActive = Boolean(selectedSession && selectedSessionId && selectedSession.remaining_seconds > 0);

  function pushToast(message: string, tone: "success" | "error" = "success") {
    setToast({ message, tone });
  }

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function loadActiveSessions() {
    try {
      const res = await api("/access/sessions/active");
      const rows = Array.isArray(res) ? res.filter((row: ActiveSession) => Number(row.remaining_seconds) > 0) : [];
      setActiveSessions(rows);
      setSelectedPatientId((current) => {
        const requested = Number(searchParams.get("patientId"));
        if (requested && rows.some((row: ActiveSession) => row.patient_id === requested)) return requested;
        return current; // a scanned patient stays picked while waiting, and opens once they approve
      });
    } catch (error: any) {
      pushToast(error.message || "Failed to load active patients", "error");
    }
  }

  async function loadHistoryPatients() {
    try {
      const res = await api("/doctor/patients/history");
      const rows: PatientHistoryRow[] = Array.isArray(res) ? res.filter((row: PatientHistoryRow) => !row.is_active) : [];
      setHistoryPatients(rows);
      // A past patient who shares again moves to "Active now"; close their past view
      setPastPatient((cur) => (cur && rows.some((r) => r.patient_id === cur.patient_id) ? cur : null));
    } catch (error: any) {
      pushToast(error.message || "Failed to load past patients", "error");
    }
  }

  async function loadSessionStatus(patientId: number) {
    try {
      const res = await api(`/access/session/status?patient_id=${patientId}`);
      const row = Array.isArray(res) ? res[0] : res;
      if (!row || row.status !== "GRANTED" || !row.id) {
        setSelectedSessionId(null);
        return null;
      }
      setSelectedSessionId(row.id);
      return Number(row.id);
    } catch (error: any) {
      setSelectedSessionId(null);
      pushToast(error.message || "Failed to load session status", "error");
      return null;
    }
  }

  async function loadOutgoing() {
    const [out, inc] = await Promise.all([api("/access/requests/outgoing").catch(() => []), api("/access/requests/incoming").catch(() => [])]);
    setOutgoing(Array.isArray(out) ? out : []);
    setIncomingCount(Array.isArray(inc) ? inc.length : 0);
  }

  function closeScan() {
    setScanning(false);
    setScanOpen(false);
  }

  useEffect(() => { api("/reports/types").then(setRecordTypes).catch(() => {}); }, []);

  // Cmd/Ctrl+K jumps to patient search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setView("patients"); showOverview(); setTimeout(() => searchRef.current?.focus()); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setSummary(null);
    if (selectedSessionId && selectedPatientId) api(`/reports/patient-summary/${selectedPatientId}`).then(setSummary).catch(() => {});
  }, [selectedSessionId, selectedPatientId]);

  useEffect(() => {
    // Doctor endpoints answer 403 until the HPR ID is verified, so don't poll them before that
    if (!isVerifiedDoctor) return;
    loadActiveSessions();
    loadHistoryPatients();
    loadOutgoing();
    const interval = window.setInterval(() => {
      loadActiveSessions();
      loadHistoryPatients();
      loadOutgoing();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [isVerifiedDoctor]);

  useEffect(() => {
    if (!selectedPatientId) {
      setSelectedSessionId(null);
      return;
    }
    loadSessionStatus(selectedPatientId);
    const interval = window.setInterval(() => loadSessionStatus(selectedPatientId), 5000);
    return () => window.clearInterval(interval);
  }, [selectedPatientId]);

  useEffect(() => {
    if (!selectedPatientId) return;
    // Access ended (or never started) and nothing is waiting: back to the overview
    if (!activeSessions.some((row) => row.patient_id === selectedPatientId) && !outgoing.some((r) => r.patient_id === selectedPatientId)) {
      setSelectedSessionId(null);
      setSelectedPatientId(null);
    }
  }, [activeSessions, outgoing, selectedPatientId]);

  async function handleScannedToken(token: string) {
    try {
      setValidating(true);
      const validateRes = await api("/qr/validate", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      const patientId = Number(validateRes?.patient_id);
      if (!validateRes?.valid || !patientId) throw new Error("QR expired or invalid");
      setRequesting(true);
      await api("/access/request-v2", {
        method: "POST",
        body: JSON.stringify({
          token,
          patient_id: patientId,
          access_context: "NORMAL",
          access_reason: purpose,
          reason_note: null,
        }),
      });
      setSelectedPatientId(patientId);
      setPastPatient(null);
      setScanOpen(false);
      pushToast("Access request sent. Waiting for patient approval.");
      await Promise.all([loadActiveSessions(), loadOutgoing()]);
    } catch (error: any) {
      pushToast(error.message || "Failed to request access", "error");
    } finally {
      setScanning(false);
      setValidating(false);
      setRequesting(false);
    }
  }

  useEffect(() => {
    if (!scanning) return;
    const id = "doctor-qr-reader";
    const element = document.getElementById(id);
    if (!element) return;
    element.innerHTML = "";
    const scanner = new Html5QrcodeScanner(
      id,
      { fps: 20, qrbox: { width: 240, height: 240 }, aspectRatio: 1, showTorchButtonIfSupported: true, videoConstraints: { facingMode: "environment" } },
      false
    );
    scanner.render(
      async (decodedText) => {
        await scanner.clear();
        handleScannedToken(decodedText);
      },
      () => {}
    );
    return () => {
      scanner.clear().catch(() => {});
    };
  }, [scanning]);

  async function handleEndSession(patientId: number) {
    try {
      await api("/access/revoke", {
        method: "POST",
        body: JSON.stringify({ patient_id: patientId, reason: "Doctor ended session" }),
      });
      if (selectedPatientId === patientId) {
        setSelectedPatientId(null);
        setSelectedSessionId(null);
      }
      pushToast("Session ended successfully.");
      await loadActiveSessions();
      await loadHistoryPatients();
    } catch (error: any) {
      pushToast(error.message || "Failed to end session", "error");
    }
  }

  async function handleVerifyHpr() {
    try {
      setVerifying(true);
      await api("/user/me/registry-id", { method: "PUT", body: JSON.stringify({ registry_id: hprInput.trim() }) });
      await refreshUser();
      pushToast("HPR ID verified. You can now access patient records.");
    } catch (error: any) {
      pushToast(errorText(error, "Verification failed"), "error");
    } finally {
      setVerifying(false);
    }
  }

  async function handleDoctorUpload() {
    if (!uploadPatient || !doctorReportFile) return;
    try {
      setUploading(true);
      const fd = new FormData();
      fd.append("patient_id", String(uploadPatient.patient_id));
      fd.append("file", doctorReportFile);
      fd.append("record_date", uploadDate);
      if (uploadType) fd.append("record_type", uploadType);
      if (doctorReportName.trim()) fd.append("summary", doctorReportName.trim());
      await apiForm("/reports/upload-by-doctor", fd);
      pushToast("Report uploaded successfully.");
      setUploadPatient(null);
      setDoctorReportName("");
      setDoctorReportFile(null);
      await Promise.all([loadActiveSessions(), loadHistoryPatients()]);
      setReportsVersion((v) => v + 1);
    } catch (error: any) {
      pushToast(error.message || "Failed to upload report", "error");
    } finally {
      setUploading(false);
    }
  }

  const q = search.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);
  const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
  // Patients always lands on the overview, even while a patient is open
  const showOverview = () => { setPastPatient(null); setSelectedPatientId(null); };
  const navItem = (key: View, label: string, icon: ReactNode, badge?: number) => (
    <button key={key} type="button" onClick={() => { setView(key); if (key === "patients") showOverview(); }} aria-current={view === key ? "page" : undefined}
      className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[15px] transition-colors ${focusRing} ${view === key ? "bg-blue-50 font-semibold text-blue-800" : "text-slate-700 hover:bg-slate-100"}`}>
      {icon}<span className="flex-1">{label}</span>
      {!!badge && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white" aria-label={`${badge} new`}>{badge}</span>}
    </button>
  );
  const groupLabel = (text: string, count?: number) => (
    <div className="flex items-center justify-between px-3 pb-1.5 pt-5 text-xs font-semibold uppercase tracking-wider text-slate-500">
      <span>{text}</span>{count !== undefined && <span className="tabular-nums">{count}</span>}
    </div>
  );
  const initials = (name: string) => name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const doctorName = user?.display_name || user?.email || "Doctor";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const stats: { label: string; value: number; note: string; tone: string; onClick?: () => void }[] = [
    { label: "Active now", value: activeSessions.length, note: "patients you can view", tone: "text-emerald-700" },
    { label: "Waiting for patient", value: outgoing.length, note: "requests sent from a scan", tone: "text-amber-700" },
    { label: "Patient requests", value: incomingCount, note: "patients asking you", tone: "text-blue-700", onClick: () => setView("requests") },
    { label: "Past patients", value: historyPatients.length, note: "access has ended", tone: "text-slate-700" },
  ];
  const allergies = summary?.allergies ?? [];
  const backBar = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <button type="button" onClick={() => { setPastPatient(null); setSelectedPatientId(null); }}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 font-semibold text-blue-700 hover:bg-blue-50 ${focusRing}`}>
        <ArrowLeft className="h-4 w-4" aria-hidden />All patients
      </button>
      {activeSessions.length > 1 && (
        <label className="flex items-center gap-2 text-slate-500">Switch patient
          <select value={pastPatient ? "" : String(selectedPatientId ?? "")} onChange={(e) => { setPastPatient(null); setSelectedPatientId(Number(e.target.value)); }}
            className="rounded-full border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/30">
            {pastPatient && <option value="">Choose…</option>}
            {activeSessions.map((s) => <option key={s.patient_id} value={s.patient_id}>{s.patient_name}</option>)}
          </select>
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">{activeSessions.length} active</span>
        </label>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 lg:grid lg:h-screen lg:grid-cols-[248px_minmax(0,1fr)] lg:overflow-hidden">
      {toast && (
        <div className="fixed right-4 top-4 z-[60]" role="status">
          <div className={`rounded-xl border px-4 py-3 text-sm font-semibold shadow-lg ${toast.tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>
            {toast.message}
          </div>
        </div>
      )}

      {/* Sidebar */}
      <aside className="flex flex-col gap-1 border-b border-slate-200 bg-white p-3 lg:border-b-0 lg:border-r">
        <Link to="/" className={`mb-1 flex items-center gap-2.5 rounded-lg px-2 py-2 ${focusRing}`}>
          <LogoMark size={32} />
          <span className="leading-tight"><Wordmark className="text-base" /><span className="block text-xs font-semibold uppercase tracking-wider text-slate-500">Clinician</span></span>
        </Link>
        <Button className="my-2 h-11 w-full" onClick={() => setScanOpen(true)} disabled={!isVerifiedDoctor}>
          <ScanLine className="mr-2 h-4 w-4" aria-hidden />Scan patient QR
        </Button>
        <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Workspace">
          {navItem("patients", "Patients", <Users className="h-5 w-5" aria-hidden />)}
          {navItem("requests", "Requests", <Inbox className="h-5 w-5" aria-hidden />, incomingCount)}
          {navItem("trust", "Trust score", <BadgeCheck className="h-5 w-5" aria-hidden />)}
          {navItem("logs", "Access log", <ScrollText className="h-5 w-5" aria-hidden />)}
          {navItem("profile", "Profile", <UserRound className="h-5 w-5" aria-hidden />)}
        </nav>
        <div className="mt-auto hidden items-center gap-3 border-t border-slate-200 px-1 pt-3 lg:flex">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-800">{initials(doctorName)}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{doctorName}</div>
            <div className={`flex items-center gap-1 text-xs font-semibold ${isVerifiedDoctor ? "text-emerald-700" : "text-amber-800"}`}>
              {isVerifiedDoctor ? <><BadgeCheck className="h-3.5 w-3.5" aria-hidden />HPR verified</> : "Not verified"}
            </div>
          </div>
          <button type="button" onClick={logout} aria-label="Sign out" title="Sign out" className={`cursor-pointer rounded-lg p-2.5 text-slate-500 hover:bg-slate-100 hover:text-red-600 ${focusRing}`}>
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {!isVerifiedDoctor ? (
        <main className="p-4 lg:overflow-y-auto lg:p-10">
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-7">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50"><ShieldCheck className="h-6 w-6 text-amber-700" aria-hidden /></span>
            <h1 className="mt-4 text-2xl font-medium tracking-[-0.03em]">Verify your HPR ID</h1>
            <p className="mt-1 text-[15px] text-slate-600">Only doctors verified with the Healthcare Professionals Registry can open patient records.</p>
            <div className="mt-5 flex gap-2">
              <Input value={hprInput} onChange={(event) => setHprInput(event.target.value)} placeholder="HPR registration ID" aria-label="HPR registration ID" />
              <Button onClick={handleVerifyHpr} isLoading={verifying} disabled={!hprInput.trim()}>Verify</Button>
            </div>
          </div>
        </main>
      ) : view === "requests" ? (
        <main className="space-y-4 p-4 lg:overflow-y-auto lg:p-10">
          <h1 className="text-3xl font-medium tracking-[-0.03em]">Requests</h1>
          <p className="text-[15px] text-slate-600">Patients who found you in the directory and asked you to see their records.</p>
          <DoctorNotifications onActionComplete={() => { loadActiveSessions(); loadHistoryPatients(); loadOutgoing(); }} />
          {incomingCount === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">No requests right now.</div>}
        </main>
      ) : view === "logs" ? (
        <main className="p-4 lg:overflow-y-auto lg:p-10"><div className="mx-auto max-w-3xl"><DoctorAccessHistory /></div></main>
      ) : view === "profile" ? (
        <main className="py-4 lg:overflow-y-auto lg:py-10"><ProfilePage embedded /></main>
      ) : view === "trust" ? (
        <main className="max-w-2xl space-y-4 p-4 lg:overflow-y-auto lg:p-10">
          <h1 className="text-3xl font-medium tracking-[-0.03em]">Trust score</h1>
          <TrustPanel />
        </main>
      ) : (
        <>
          {/* Patient detail, or today's overview when no patient is open */}
          <main className="p-4 lg:overflow-y-auto lg:px-8 lg:py-7">
            {pastPatient ? (
              <div className="mx-auto max-w-3xl space-y-5">
                {backBar}
                <header className="rounded-2xl border border-slate-200 bg-white p-5">
                  <div className="flex flex-wrap items-start gap-4">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-slate-200 text-lg font-semibold text-slate-600">{initials(pastPatient.patient_name)}</span>
                    <div className="min-w-0 flex-1">
                      <h1 className="text-2xl font-medium tracking-[-0.03em]">{pastPatient.patient_name}</h1>
                      <p className="mt-0.5 text-[15px] text-slate-600">Past patient · last seen {fmtDate(pastPatient.last_accessed_at)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => setDictationFor({ patient_id: pastPatient.patient_id, patient_name: pastPatient.patient_name })}>
                        <Mic className="mr-2 h-4 w-4" aria-hidden />Record note
                      </Button>
                      <Button variant="outline" onClick={() => setUploadPatient({ patient_id: pastPatient.patient_id, patient_name: pastPatient.patient_name })}>
                        <Upload className="mr-2 h-4 w-4" aria-hidden />Upload report
                      </Button>
                    </div>
                  </div>
                </header>
                <section className="flex flex-col items-start gap-5 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100"><EyeOff className="h-7 w-7 text-slate-600" aria-hidden /></span>
                  <div className="flex-1">
                    <h2 className="text-lg font-semibold">Their records are hidden</h2>
                    <p className="mt-1 text-[15px] text-slate-600">Access ended, so you can't see their records now. You can still add a prescription, advice or a report for them. To see their records again, scan their QR.</p>
                  </div>
                  <Button variant="outline" className="h-11 shrink-0" onClick={() => setScanOpen(true)}><ScanLine className="mr-2 h-4 w-4" aria-hidden />Scan QR</Button>
                </section>
              </div>
            ) : !sessionActive || !selectedSession || !selectedSessionId ? (
              <div className="mx-auto max-w-6xl space-y-6">
                <header className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-500">{today}</p>
                    <h1 className="mt-1 text-3xl font-medium tracking-[-0.03em]">{greeting}, {doctorName.split(" ").slice(0, 2).join(" ")}</h1>
                  </div>
                  <label className="relative w-full sm:w-80">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
                    <input ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patients" aria-label="Search patients"
                      className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-12 text-[15px] focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/30" />
                    <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded border border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-500">⌘K</kbd>
                  </label>
                </header>
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                  {stats.map((s) => {
                    const body = (<>
                      <div className={`text-3xl font-semibold tabular-nums ${s.tone}`}>{s.value}</div>
                      <div className="mt-1 text-sm font-semibold">{s.label}</div>
                      <div className="text-xs text-slate-500">{s.note}</div>
                    </>);
                    return s.onClick
                      ? <button key={s.label} type="button" onClick={s.onClick} className={`flex cursor-pointer flex-col items-start justify-start rounded-2xl border border-slate-200 bg-white p-4 text-left transition-[border-color,transform,box-shadow] duration-150 ease-ui hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_8px_24px_rgba(17,17,17,0.08)] motion-reduce:transform-none ${focusRing}`}>{body}</button>
                      : <div key={s.label} className="rounded-2xl border border-slate-200 bg-white p-4">{body}</div>;
                  })}
                </div>

                <section aria-label="Active now">
                  {groupLabel("Active now", activeSessions.length)}
                  {activeSessions.length === 0 ? (
                    <div className="flex flex-col items-start gap-5 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
                      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-blue-50"><QrCode className="h-7 w-7 text-blue-700" aria-hidden /></span>
                      <div className="flex-1">
                        <h2 className="text-lg font-semibold">See a patient</h2>
                        <p className="mt-1 text-[15px] text-slate-600">Scan the QR on their phone and choose a purpose. Their records open here once they approve.</p>
                      </div>
                      <Button className="h-11 shrink-0" onClick={() => setScanOpen(true)}><ScanLine className="mr-2 h-4 w-4" aria-hidden />Scan patient QR</Button>
                    </div>
                  ) : (
                    <div className="grid gap-3 lg:grid-cols-2">
                      {activeSessions.filter((s) => match(s.patient_name)).map((s) => {
                        const frac = Math.min(1, s.remaining_seconds / (s.total_seconds || s.remaining_seconds || 1));
                        const low = s.remaining_seconds < 600;
                        const shared = s.shared_count ?? 0;
                        return (
                          <article key={s.patient_id} className="rounded-2xl border border-slate-200 bg-white p-5 transition-shadow hover:shadow-[0_8px_24px_rgba(17,17,17,0.06)]">
                            <div className="flex items-center gap-3">
                              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-800">{initials(s.patient_name)}</span>
                              <div className="min-w-0 flex-1">
                                <h3 className="truncate text-lg font-semibold">{s.patient_name}</h3>
                                <p className="text-sm text-slate-500">{purposeLabel(s.purpose ?? null)}</p>
                              </div>
                            </div>
                            <div className="mt-4 flex items-center justify-between gap-3 text-sm">
                              <span className={`font-semibold ${low ? "text-amber-700" : "text-emerald-700"}`}>{fmtRemaining(s.remaining_seconds)}</span>
                              <span className="truncate text-slate-500">{shared ? `${shared} record${shared > 1 ? "s" : ""} shared` : "Profile only, no records shared"}{s.newest_shared ? ` · new: ${s.newest_shared}` : ""}</span>
                            </div>
                            <div className="mt-1.5 h-1.5 rounded-full bg-slate-100" aria-hidden><div className={`h-1.5 rounded-full ${low ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${Math.max(3, frac * 100)}%` }} /></div>
                            <div className="mt-4 flex gap-2">
                              <Button className="h-10 flex-1" onClick={() => { setPastPatient(null); setSelectedPatientId(s.patient_id); }}>{shared ? "Open records" : "Open profile"}</Button>
                              <Button variant="outline" className="h-10" onClick={() => setDictationFor({ patient_id: s.patient_id, patient_name: s.patient_name })}><Mic className="mr-2 h-4 w-4" aria-hidden />Record note</Button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>

                {(outgoing.length > 0 || historyPatients.length > 0) && (
                  <div className="grid gap-6 lg:grid-cols-2">
                    <section aria-label="Waiting for patient">
                      {groupLabel("Waiting for patient", outgoing.length)}
                      {outgoing.length === 0 ? <p className="px-3 text-sm text-slate-500">Nobody right now.</p> : (
                        <div className="space-y-2">
                          {outgoing.filter((r) => match(r.patient_name)).map((r) => (
                            <div key={r.id} className="flex items-center gap-3 rounded-2xl border border-dashed border-amber-300 bg-amber-50/50 p-4">
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800"><Clock3 className="h-4 w-4" aria-hidden /></span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold">{r.patient_name}</span>
                                <span className="block text-sm text-amber-800">{purposeLabel(r.access_reason)} · they approve on their phone</span>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                    <section aria-label="Seen before">
                      {groupLabel("Seen before", historyPatients.length)}
                      {historyPatients.length === 0 ? <p className="px-3 text-sm text-slate-500">No past patients yet.</p> : (
                        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                          {historyPatients.filter((p) => match(p.patient_name)).slice(0, allPast || q ? undefined : 4).map((p) => (
                            <div key={p.patient_id} className="flex items-center hover:bg-slate-50">
                              <button type="button" onClick={() => setPastPatient(p)} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-4 py-2.5 text-left ${focusRing}`}>
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold text-slate-600">{initials(p.patient_name)}</span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[15px] font-semibold">{p.patient_name}</span>
                                  <span className="block text-xs text-slate-500">Last seen {fmtDate(p.last_accessed_at)}</span>
                                </span>
                              </button>
                              <button type="button" onClick={() => setDictationFor({ patient_id: p.patient_id, patient_name: p.patient_name })}
                                className={`mr-2 cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 ${focusRing}`}>Record note</button>
                            </div>
                          ))}
                          {historyPatients.length > 4 && !q && (
                            <button type="button" onClick={() => setAllPast(!allPast)} className={`w-full cursor-pointer px-4 py-2.5 text-left text-sm font-semibold text-blue-700 hover:bg-slate-50 ${focusRing}`}>
                              {allPast ? "Show fewer" : `Show all ${historyPatients.length}`}
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                )}
              </div>
            ) : (
              <div className="mx-auto max-w-6xl space-y-4">
                {backBar}
                <header className="flex flex-wrap items-center gap-5 rounded-2xl border border-slate-200 bg-white p-5">
                  <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xl font-semibold text-emerald-800">{initials(selectedSession.patient_name)}</span>
                  <div className="min-w-0 flex-1">
                    <h1 className="text-2xl font-medium tracking-[-0.03em]">{selectedSession.patient_name}</h1>
                    <p className="mt-0.5 text-[15px] text-slate-600">
                      {[summary?.age && `${summary.age} yrs`, summary?.gender && summary.gender[0].toUpperCase() + summary.gender.slice(1), summary?.blood_group && `Blood ${summary.blood_group}`, selectedSession.purpose && purposeLabel(selectedSession.purpose)].filter(Boolean).join(" · ") || (summary ? "No age or blood group on file" : "Loading details…")}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {allergies.map((a) => <span key={a} className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-200">Allergy: {a}</span>)}
                      {summary?.abha_number && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700"><BadgeCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden />ABHA {summary.abha_number}</span>}
                    </div>
                  </div>
                  {(() => {
                    const frac = Math.min(1, selectedSession.remaining_seconds / (selectedSession.total_seconds || selectedSession.remaining_seconds || 1));
                    const low = selectedSession.remaining_seconds < 600;
                    const mins = Math.ceil(selectedSession.remaining_seconds / 60);
                    return (
                      <div className={`flex items-center gap-3 rounded-xl px-4 py-3 ${low ? "bg-amber-50" : "bg-emerald-50"}`} role="timer" aria-label={`Access ends in ${fmtRemaining(selectedSession.remaining_seconds).replace(" left", "")}`}>
                        <div className="relative h-11 w-11 rounded-full" style={{ background: `conic-gradient(${low ? "#f59e0b" : "#10b981"} ${frac * 360}deg, ${low ? "#fde68a" : "#d1fae5"} 0)` }}>
                          <div className={`absolute inset-1.5 rounded-full ${low ? "bg-amber-50" : "bg-emerald-50"}`} />
                        </div>
                        <div><div className={`text-lg font-semibold ${low ? "text-amber-800" : "text-emerald-800"}`}>{mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}</div><div className={`text-xs font-semibold ${low ? "text-amber-700" : "text-emerald-700"}`}>access left</div></div>
                      </div>
                    );
                  })()}
                  <div className="flex flex-col gap-2">
                    <Button className="h-10" onClick={() => setDictationFor({ patient_id: selectedSession.patient_id, patient_name: selectedSession.patient_name })}>
                      <Mic className="mr-2 h-4 w-4" aria-hidden />Record note
                    </Button>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" className="flex-1" onClick={() => setUploadPatient({ patient_id: selectedSession.patient_id, patient_name: selectedSession.patient_name })}>
                        <Upload className="mr-1.5 h-4 w-4" aria-hidden />Upload
                      </Button>
                      <Button size="sm" variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => handleEndSession(selectedSession.patient_id)}>End</Button>
                    </div>
                  </div>
                </header>

                {summary && (
                  <div className="grid gap-3 md:grid-cols-3">
                    {([["Conditions", summary.chronic_conditions], ["Medications", summary.current_medications], ["Latest values", summary.latest_vitals]] as const).map(([label, values]) => (
                      <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</div>
                        {values.length
                          ? <ul className="mt-2 space-y-1 text-[15px]">{values.map((v) => <li key={v}>{v}</li>)}</ul>
                          : <p className="mt-2 text-[15px] text-slate-500">None recorded</p>}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex gap-6 border-b border-slate-200" role="tablist" aria-label="Patient view">
                  {([["timeline", "Records timeline"], ["history", "Shared history"]] as const).map(([t, label]) => (
                    <button key={t} type="button" role="tab" aria-selected={detailTab === t} onClick={() => setDetailTab(t)}
                      className={`-mb-px cursor-pointer border-b-2 px-1 pb-2.5 text-[15px] font-semibold transition-colors ${focusRing} ${detailTab === t ? "border-blue-600 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-900"}`}>
                      {label}
                    </button>
                  ))}
                </div>

                {detailTab === "timeline"
                  ? <DoctorReportList key={`${selectedSessionId}-${reportsVersion}`} patientId={selectedSession.patient_id} sessionId={selectedSessionId} showSummary={false} />
                  : <SharedHistoryPanel patientId={selectedSession.patient_id} />}
              </div>
            )}
          </main>
        </>
      )}

      {scanOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-labelledby="scan-title"
          onKeyDown={(e) => e.key === "Escape" && closeScan()}>
          <div className="w-full max-w-md space-y-4 rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <button type="button" className="rounded px-1 text-blue-600 hover:underline" onClick={closeScan}>Cancel</button>
              <h2 id="scan-title" className="font-semibold">Scan patient QR</h2>
              <span className="w-12" />
            </div>
            <label className="block text-sm font-medium text-slate-700">
              Purpose of access
              <select autoFocus value={purpose} onChange={(event) => setPurpose(event.target.value)} disabled={scanning} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px]">
                {ACCESS_PURPOSES.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
              </select>
            </label>
            <p className="text-sm text-slate-600">The patient sees this purpose before they approve.</p>
            {scanning ? <div id="doctor-qr-reader" className="w-full overflow-hidden rounded-2xl" /> : (
              <Button className="w-full" onClick={() => setScanning(true)} disabled={validating || requesting}>
                <ScanLine className="mr-2 h-4 w-4" />{validating ? "Checking QR…" : requesting ? "Sending request…" : "Start camera"}
              </Button>
            )}
          </div>
        </div>
      )}

      {dictationFor && (
        <DictationModal patientId={dictationFor.patient_id} patientName={dictationFor.patient_name} onClose={() => setDictationFor(null)}
          onSaved={(message) => { setDictationFor(null); pushToast(message); setReportsVersion((v) => v + 1); }} />
      )}

      {uploadPatient && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-labelledby="upload-title">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <button type="button" className="rounded px-1 text-blue-600 hover:underline" onClick={() => { setUploadPatient(null); setDoctorReportName(""); setDoctorReportFile(null); }}>Cancel</button>
              <h2 id="upload-title" className="font-semibold">Upload report</h2>
              <button type="button" className="rounded px-1 font-semibold text-blue-600 hover:underline disabled:opacity-40 disabled:no-underline" onClick={handleDoctorUpload} disabled={uploading || !doctorReportFile}>
                {uploading ? "Uploading…" : "Upload"}
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600">For {uploadPatient.patient_name}. Shows as doctor-verified in their records.</p>
            <div className="mt-4 space-y-3">
              <select value={uploadType} onChange={(event) => setUploadType(event.target.value)} className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-[15px]" aria-label="Record type">
                <option value="">Record type: detect automatically</option>
                {recordTypes.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <Input type="date" value={uploadDate} onChange={(event) => setUploadDate(event.target.value)} aria-label="Visit or report date" />
              <Input value={doctorReportName} onChange={(event) => setDoctorReportName(event.target.value)} placeholder="Short clinical summary (optional)" maxLength={280} />
              <input type="file" onChange={(event) => setDoctorReportFile(event.target.files?.[0] || null)} aria-label="Report file" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
