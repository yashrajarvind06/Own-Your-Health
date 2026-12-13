import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FlaskConical, Stethoscope } from "lucide-react";
import { api } from "../api";
import { Button } from "../components/ui/Button";
import ClinicianAuthShell, { fieldClass } from "../components/ClinicianAuthShell";

const ROLES = [
  { key: "doctor", label: "Doctor", icon: Stethoscope, registry: "HPR registration number", placeholder: "HPR1234567890", help: "Checked against the Healthcare Professionals Registry." },
  { key: "lab", label: "Diagnostic lab", icon: FlaskConical, registry: "HFR facility ID", placeholder: "HFR1000000001", help: "Checked against the Health Facility Registry." },
] as const;
type Role = (typeof ROLES)[number]["key"];

/** Clinician registration for doctors and labs. Patients sign up in the patient app. */
export default function Register() {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("doctor");
  const [registryId, setRegistryId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const current = ROLES.find((r) => r.key === role)!;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, role, display_name: displayName, registry_id: registryId.trim() }),
      });
      localStorage.setItem("token", res.access_token);
      localStorage.setItem("role", res.role);
      localStorage.setItem("user_id", String(res.user_id));
      window.dispatchEvent(new Event("auth-change")); // lets AuthContext pick up the new session
      navigate(res.role === "lab" ? "/lab" : "/doctor");
    } catch (err: any) {
      setError(err.message || "Registration failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ClinicianAuthShell
      eyebrow="Clinician registration"
      title="Set up your workspace"
      subtitle="For doctors and diagnostic labs, verified against the national registries."
      footer={
        <p className="mt-6 text-[15px] text-slate-600">
          Already registered?{" "}
          <Link to="/login" className="font-semibold text-blue-700 hover:underline">Sign in</Link>
        </p>
      }
    >
      <form onSubmit={submit} className="mt-8 space-y-5">
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        <fieldset>
          <legend className="mb-1.5 block text-sm font-medium text-slate-700">I'm registering as</legend>
          <div className="grid grid-cols-2 gap-2">
            {ROLES.map(({ key, label, icon: Icon }) => (
              <button key={key} type="button" onClick={() => setRole(key)} aria-pressed={role === key}
                className={`flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-[15px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${role === key ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-300 bg-white text-slate-700 hover:border-slate-400"}`}>
                <Icon className="h-4 w-4" aria-hidden />{label}
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="name" className="mb-1.5 block text-sm font-medium text-slate-700">{role === "lab" ? "Lab name" : "Full name"}</label>
          <input id="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required autoComplete={role === "lab" ? "organization" : "name"}
            placeholder={role === "lab" ? "City Diagnostics" : "Dr. Priya Nair"} className={fieldClass} />
        </div>
        <div>
          <label htmlFor="registry" className="mb-1.5 block text-sm font-medium text-slate-700">{current.registry}</label>
          <input id="registry" value={registryId} onChange={(e) => setRegistryId(e.target.value)} required aria-describedby="registry-help"
            placeholder={current.placeholder} className={fieldClass} />
          <p id="registry-help" className="mt-1.5 text-sm text-slate-500">{current.help}</p>
        </div>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">Work email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email"
            placeholder="dr.name@hospital.in" className={fieldClass} />
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">Password</label>
          <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password"
            minLength={8} aria-describedby="password-help" className={fieldClass} />
          <p id="password-help" className="mt-1.5 text-sm text-slate-500">At least 8 characters.</p>
        </div>
        <Button className="h-12 w-full text-base" size="lg" isLoading={loading}>Create clinician account</Button>
      </form>
    </ClinicianAuthShell>
  );
}
