// BOTH: sends the reminders. Paste this into a Supabase Edge Function named
// exactly "send-reminders", and turn its JWT verification OFF.
// (It checks its own secret, which the database makes and sends for you.)
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const v = k.default ?? Object.values(k)[0];
    if (v) return v as string;
  } catch { /* fall back to the older key */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();

async function rpc(name: string, args: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: KEY };
  if (KEY.startsWith("ey")) headers.Authorization = `Bearer ${KEY}`;
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${name}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return new Response("Not allowed", { status: 401 });
  try {
    const job = await rpc("push_tick", { p_secret: secret });
    if (job.need_keys) {
      const k = webpush.generateVAPIDKeys();
      await rpc("push_keys", { p_secret: secret, p_public: k.publicKey, p_private: k.privateKey });
      return Response.json({ keys: "created" });
    }
    const gone: string[] = [];
    let sent = 0;
    await Promise.all(job.messages.flatMap((m: any) => m.subs.map(async (s: any) => {
      try {
        const d = webpush.generateRequestDetails(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: m.title, body: m.body, tag: m.tag }),
          { vapidDetails: { subject: job.subject, publicKey: job.public, privateKey: job.private }, TTL: 43200, urgency: "high" },
        );
        const headers = { ...d.headers } as Record<string, string>;
        delete headers["Content-Length"];
        const r = await fetch(d.endpoint, { method: "POST", headers, body: new Uint8Array(d.body) });
        if (r.status === 404 || r.status === 410) gone.push(s.endpoint);
        else if (!r.ok) console.error("push failed", r.status, await r.text());
        else sent++;
      } catch (e) { console.error("push error", e); }
    })));
    if (gone.length) await rpc("push_gone", { p_secret: secret, p_endpoints: gone });
    return Response.json({ sent });
  } catch (e) {
    console.error(e);
    return new Response("Failed", { status: 500 });
  }
});
