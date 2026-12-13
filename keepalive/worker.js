// Every 10 minutes: keeps Render's free backend awake (it sleeps after 15 idle minutes) and gives
// Supabase real database activity (it pauses free projects after a week without any).
// An unknown emergency-card token makes the backend run one indexed lookup and answer 404.
const URL = "https://ownyourhealth.onrender.com/api/emergency-qr/card/keepalive-ping";
const ok = (status) => status === 404 || status === 200; // 404 = backend and database both answered

export default {
  async scheduled(_event, _env, ctx) {
    ctx.waitUntil(fetch(URL).then((r) => console.log("ping", r.status, ok(r.status) ? "ok" : "PROBLEM")));
  },
  // Visiting the worker URL pings once and shows the result, for checking it by hand.
  async fetch() {
    const t = Date.now();
    const r = await fetch(URL);
    return new Response(`backend + database ${ok(r.status) ? "OK" : "PROBLEM"} (HTTP ${r.status}) in ${Date.now() - t} ms\n`);
  },
};
