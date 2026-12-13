import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../api";
import { Button } from "../components/ui/Button";
import { useAuth } from "../context/AuthContext";
import { PATIENT_APP_URL } from "../components/PatientAppMoved";
import ClinicianAuthShell, { fieldClass } from "../components/ClinicianAuthShell";

/** Clinician sign-in for doctors and diagnostic labs. Patients are sent to the patient app. */
export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { login } = useAuth();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      login(res.access_token, { id: res.user_id, email, role: res.role });
      if (res.role === "patient") return window.location.assign(PATIENT_APP_URL); // patients use the patient app
      navigate(({ doctor: "/doctor", lab: "/lab" } as Record<string, string>)[res.role] ?? "/");
    } catch (err: any) {
      setError(err.message || "Sign-in failed. Check your email and password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ClinicianAuthShell
      eyebrow="Clinician sign-in"
      title="Sign in to your workspace"
      subtitle="For doctors and diagnostic labs."
      footer={
        <p className="mt-6 text-[15px] text-slate-600">
          New to OwnYourHealth?{" "}
          <Link to="/register" className="whitespace-nowrap font-semibold text-blue-700 hover:underline">Register with your HPR ID</Link>
        </p>
      }
    >
      <form onSubmit={submit} className="mt-8 space-y-5">
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">Work email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email"
            placeholder="dr.name@hospital.in" className={fieldClass} />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium text-slate-700">Password</label>
            <Link to="/forgot-password" className="text-sm font-semibold text-blue-700 hover:underline">Forgot password?</Link>
          </div>
          <div className="relative">
            <input id="password" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
              required autoComplete="current-password" className={`${fieldClass} pr-12`} />
            <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
        </div>
        <Button className="h-12 w-full text-base" size="lg" isLoading={loading}>Sign in to workspace</Button>
      </form>
    </ClinicianAuthShell>
  );
}
