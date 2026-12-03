// Shared server helpers. The browser only ever holds a session on the PORTAL Supabase project (auth only);
// every data read goes through these functions, which call the MAIN project's portal.* RPCs with the service role
// and always pass the caller's own account id.
const clean = (u) => String(u || "").trim().replace(/\/(rest|auth)\/v1\/?$/i, "").replace(/\/+$/, "");
const PORTAL_URL = clean(process.env.PORTAL_SUPABASE_URL);
const PORTAL_ANON = (process.env.PORTAL_SUPABASE_ANON_KEY || "").trim();
const MAIN_URL = clean(process.env.MAIN_SUPABASE_URL) || "https://tciwjnbnskphpzyoczfb.supabase.co";
const MAIN_SERVICE = (process.env.MAIN_SUPABASE_SERVICE_ROLE_KEY || "").trim();

export function envProblem() {
  if (!PORTAL_URL || !PORTAL_ANON) return "PORTAL_SUPABASE_URL / PORTAL_SUPABASE_ANON_KEY are not set";
  if (!MAIN_SERVICE) return "MAIN_SUPABASE_SERVICE_ROLE_KEY is not set";
  return null;
}

async function call(url, init) {
  const r = await fetch(url, init);
  const text = await r.text();
  let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  return { ok: r.ok, status: r.status, body };
}

// main-project RPC in schema portal, service role
export async function rpc(fn, args) {
  const r = await call(`${MAIN_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: MAIN_SERVICE, authorization: `Bearer ${MAIN_SERVICE}`, "content-type": "application/json", "content-profile": "portal", "accept-profile": "portal" },
    body: JSON.stringify(args || {}),
  });
  if (!r.ok) throw new Error((r.body && (r.body.message || r.body.hint || r.body.error)) || `Database error ${r.status}`);
  return r.body;
}

// A signed download link for a file in a MAIN-project storage bucket (service role; works whether the bucket is
// public or private - 3 Dec: Seaspeed could not open tank / cleaning certificates through the plain public URL).
// `path` may be a bucket path or a full public / signed URL of that bucket; returns null when it cannot sign.
export async function signedFileUrl(bucket, path, expiresIn = 3600) {
  let p = String(path || "").trim();
  if (!p) return null;
  const m = p.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?]+)/);
  if (m) { bucket = decodeURIComponent(m[1]); p = decodeURIComponent(m[2]); }
  const r = await call(`${MAIN_URL}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${p.split("/").map(encodeURIComponent).join("/")}`, {
    method: "POST", headers: { apikey: MAIN_SERVICE, authorization: `Bearer ${MAIN_SERVICE}`, "content-type": "application/json" },
    body: JSON.stringify({ expiresIn }),
  });
  const s = r.ok && r.body && (r.body.signedURL || r.body.signedUrl);
  return s ? `${MAIN_URL}/storage/v1${s.startsWith("/") ? "" : "/"}${s}` : null;
}

// Who is calling: verifies the portal-project JWT, then resolves the portal user + account in the main project.
export async function caller(req) {
  const preview = String(req.headers["x-genesis-preview"] || "").trim();
  if (preview) {
    if (!/^[0-9a-f-]{36}$/i.test(preview)) return null;
    const session = await rpc("preview_session", { p_token: preview });
    if (!session || !session.account) return null;
    return { email: session.user.email, session, preview: session.preview };
  }
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const u = await call(`${PORTAL_URL}/auth/v1/user`, { headers: { apikey: PORTAL_ANON, authorization: `Bearer ${token}` } });
  if (!u.ok || !u.body || !u.body.email) return null;
  const email = String(u.body.email).toLowerCase();
  const session = await rpc("whoami", { p_email: email });
  if (!session || !session.account) return { email, session: null };
  return { email, session };
}

export function send(res, status, body) { res.status(status).json(body); }

// wraps a handler: env check, auth, errors
export function guard(fn, { needAccount = true } = {}) {
  return async (req, res) => {
    const p = envProblem();
    if (p) return send(res, 500, { error: `Portal is not configured: ${p}` });
    try {
      const who = await caller(req);
      if (!who) return send(res, 401, { error: req.headers["x-genesis-preview"] ? "This preview link has expired - open the portal again from the Tank App (CRM > Customer portal)." : "Please sign in" });
      if (needAccount && !who.session) return send(res, 403, { error: "This login is not linked to a company account. Please contact Genesis." });
      if (who.preview && req.method !== "GET") return send(res, 403, { error: "This is a read-only preview of the portal - nothing can be changed here." });
      return await fn(req, res, who);
    } catch (e) {
      return send(res, 500, { error: e.message || String(e) });
    }
  };
}
