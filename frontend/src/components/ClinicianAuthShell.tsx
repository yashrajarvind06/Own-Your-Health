import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Clock3, ScrollText, ShieldCheck } from "lucide-react";
import { PATIENT_APP_URL } from "./PatientAppMoved";
import { LogoMark, Wordmark } from "./OwnYourHealthLogo";

const POINTS = [
  { icon: BadgeCheck, title: "HPR-verified access only", text: "Records open only for doctors verified with the Healthcare Professionals Registry." },
  { icon: Clock3, title: "Exactly what the patient approved", text: "You see the record types they chose, for as long as they allow." },
  { icon: ScrollText, title: "Every view is logged", text: "Patients see who opened what and when, so trust stays on both sides." },
];

/** Shared full-window shell for clinician sign-in and registration: brand panel left, form right. */
export default function ClinicianAuthShell({ eyebrow, title, subtitle, children, footer }: {
  eyebrow: string; title: string; subtitle: string; children: ReactNode; footer: ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-white font-sans text-slate-900 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#0B1B33] p-12 text-white lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl" />
        <Link to="/" className="relative flex items-center gap-3">
          <LogoMark size={40} />
          <span className="text-xl font-semibold tracking-tight">OwnYourHealth <span className="font-normal text-blue-200">for Clinicians</span></span>
        </Link>

        <div className="relative max-w-md">
          <h1 className="text-[2.6rem] font-medium leading-[1.1] tracking-[-0.03em]">Patient records, opened with the patient's consent.</h1>
          <ul className="mt-9 space-y-5">
            {POINTS.map(({ icon: Icon, title: t, text }) => (
              <li key={t} className="flex gap-4">
                <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10"><Icon className="h-5 w-5 text-blue-200" aria-hidden /></span>
                <span>
                  <span className="block font-semibold">{t}</span>
                  <span className="mt-0.5 block text-[15px] leading-relaxed text-slate-300">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* An approved request as it appears in the workspace (sample data) */}
        <div className="relative max-w-md rounded-2xl bg-white p-4 text-slate-900 shadow-2xl" aria-hidden>
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800">AM</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">Aarav Mehta</div>
              <div className="text-sm text-slate-500">21 yrs · Blood B+ · ABHA linked</div>
            </div>
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Approved</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5 text-xs font-medium">
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-blue-700">Lab reports</span>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-blue-700">Prescriptions</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">Treatment · 24 h</span>
          </div>
        </div>
      </aside>

      <main className="flex flex-col px-6 py-10 sm:px-12">
        <Link to="/" className="flex items-center gap-2 lg:hidden">
          <LogoMark size={34} /><Wordmark className="text-lg" />
        </Link>

        <div className="mx-auto flex w-full max-w-sm flex-1 animate-enter flex-col justify-center py-10 motion-reduce:animate-none">
          <p className="text-sm font-semibold uppercase tracking-wider text-blue-700">{eyebrow}</p>
          <h2 className="mt-2 text-[2rem] font-medium leading-tight tracking-[-0.03em]">{title}</h2>
          <p className="mt-2 text-[15px] text-slate-600">{subtitle}</p>
          {children}
          {footer}
          <div className="mt-10 border-t border-slate-200 pt-6">
            <a href={PATIENT_APP_URL} className="group flex min-h-[44px] items-center justify-between text-[15px] text-slate-600 hover:text-slate-900">
              <span>Are you a patient? <span className="font-semibold text-blue-700">Open the patient app</span></span>
              <ArrowRight className="h-4 w-4 text-blue-700 transition-transform duration-150 group-hover:translate-x-[3px] motion-reduce:transition-none" aria-hidden />
            </a>
          </div>
        </div>

        <p className="mx-auto flex max-w-sm items-center gap-2 text-sm text-slate-500">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />Every action in this workspace is logged and visible to the patient.
        </p>
      </main>
    </div>
  );
}

/** Field styling shared by the clinician forms. */
export const fieldClass = "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 shadow-sm transition-colors placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/30";
