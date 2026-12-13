import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Button } from "../components/ui/Button";
import ClinicianAuthShell, { fieldClass } from "../components/ClinicianAuthShell";

/** Email a reset code, then set a new password with it (backend: /auth/password/forgot and /reset). */
export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ dev_otp?: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const run = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try { await fn(); } catch (err: any) { setError(err.message || "Something went wrong"); } finally { setLoading(false); }
  };
  const request = run(async () => setSent(await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email }) })));
  const reset = run(async () => {
    await api("/auth/password/reset", { method: "POST", body: JSON.stringify({ email, code: code.trim(), new_password: password }) });
    setDone(true);
  });

  return (
    <ClinicianAuthShell
      eyebrow="Reset password"
      title={done ? "Password changed" : "Forgot your password?"}
      subtitle={done ? "Sign in with your new password." : "We'll email a 6-digit code to your work email."}
      footer={<p className="mt-6 text-[15px] text-slate-600"><Link to="/login" className="font-semibold text-blue-700 hover:underline">Back to sign in</Link></p>}
    >
      {!done && (
        <form onSubmit={sent ? reset : request} className="mt-8 space-y-5">
          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
          <div>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">Work email</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!!sent}
              autoComplete="email" placeholder="dr.name@hospital.in" className={fieldClass} />
          </div>
          {sent && (
            <>
              <p className="text-sm text-slate-600">
                If an account uses this email, a code is on its way.{sent.dev_otp && ` (Demo code: ${sent.dev_otp})`}
              </p>
              <div>
                <label htmlFor="code" className="mb-1.5 block text-sm font-medium text-slate-700">6-digit code</label>
                <input id="code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required
                  autoComplete="one-time-code" className={fieldClass} />
              </div>
              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">New password</label>
                <input id="password" type="password" minLength={8} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)}
                  required autoComplete="new-password" className={fieldClass} />
                <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>
              </div>
            </>
          )}
          <Button className="h-12 w-full text-base" size="lg" isLoading={loading}>{sent ? "Set new password" : "Email me a code"}</Button>
        </form>
      )}
    </ClinicianAuthShell>
  );
}
