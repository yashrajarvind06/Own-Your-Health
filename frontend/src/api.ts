const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:8000";

/** File links come back relative to the backend ("/api/files/..."); S3 links are already absolute. */
export const fileUrl = (url: string) => (url.startsWith("http") ? url : `${API_BASE}${url}`);

/** Throws an Error carrying FastAPI's "detail" text, so toasts show a readable message. */
async function send(path: string, init: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (res.status === 401) window.dispatchEvent(new Event("auth-error-401"));
  if (!res.ok) {
    const body = await res.text();
    let message = body || res.statusText;
    try {
      const detail = JSON.parse(body).detail;
      if (detail) message = typeof detail === "string" ? detail : JSON.stringify(detail);
    } catch { /* not JSON */ }
    throw new Error(message);
  }
  return res.json();
}

const auth = (): Record<string, string> => {
  const token = localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export function api(path: string, init?: RequestInit) {
  return send(path, { ...init, headers: { "Content-Type": "application/json", ...auth(), ...(init?.headers || {}) } });
}

export function apiForm(path: string, form: FormData) {
  return send(path, { method: "POST", body: form, headers: auth() });
}
