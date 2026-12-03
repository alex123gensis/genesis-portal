// GET /api/documents?job= -> issued B/L, Genesis invoices, uploaded invoice files, tank certificates, MSDS.
// Tank and cleaning certificates come back as signed links made with the service role (3 Dec: the plain public
// URLs did not open for the agent), with the public URL as a fallback when signing fails.
import { guard, rpc, send, signedFileUrl } from "./_lib.js";
const MAIN_URL = String(process.env.MAIN_SUPABASE_URL || "").trim().replace(/\/(rest|auth)\/v1\/?$/i, "").replace(/\/+$/, "") || "https://tciwjnbnskphpzyoczfb.supabase.co";
const pub = (bucket, path) => `${MAIN_URL}/storage/v1/object/public/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
export default guard(async (req, res, who) => {
  const job = String((req.query && req.query.job) || "").trim();
  if (!job) return send(res, 400, { error: "job is needed" });
  const d = await rpc("account_documents", { p_account: who.session.account.id, p_job: job });
  if (d && Array.isArray(d.tanks)) {
    for (const t of d.tanks) {
      for (const f of t.files || []) f.url = (await signedFileUrl("tank-certificates", f.path).catch(() => null)) || pub("tank-certificates", f.path);
      if (t.cleaningCertUrl) t.cleaningCertUrl = (await signedFileUrl("tank-certificates", t.cleaningCertUrl).catch(() => null)) || t.cleaningCertUrl;
    }
  }
  if (d && d.msdsUrl) d.msdsUrl = (await signedFileUrl("msds", d.msdsUrl).catch(() => null)) || d.msdsUrl;
  send(res, 200, d);
});
