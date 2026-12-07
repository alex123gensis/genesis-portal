// Customer / agent dashboard (Inventory 126). GET -> everything for the landing page; POST { tankId, action, date, note } ->
// record a survey result (APPROVE / REJECT) or a release order (RELEASE) for a tank on one of the caller's bookings.
import { guard, rpc, send } from "./_lib.js";
export default guard(async (req, res, who) => {
  const acc = who.session.account;
  if (req.method === "GET") return send(res, 200, (await rpc("account_dashboard", { p_account: acc.id })) || {});
  if (req.method === "POST") {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const action = String(b.action || "").toUpperCase();
    if (!b.tankId || !["APPROVE", "REJECT", "RELEASE"].includes(action)) return send(res, 400, { error: "tankId and action (APPROVE / REJECT / RELEASE) are needed" });
    const r = await rpc("customer_tank_survey", { p_account: acc.id, p_email: who.email, p_tank_id: String(b.tankId), p_action: action, p_date: b.date || null, p_note: b.note || null });
    return send(res, 200, r);
  }
  send(res, 405, { error: "Method not allowed" });
});
