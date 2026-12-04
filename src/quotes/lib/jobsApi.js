import { supabase } from "../supabaseClient.js";
import { fetchTanksForJob, fetchJobTankMovements } from "./quotesApi.js";
import { saveInvoice, expectedFor, HEAD_KEYWORDS, norm } from "./invoiceApi.js";
import { totalSell, totalCost, customerSellUsd, quoteTypeLabel, fmt, COST_SECTIONS, COST_SECTION_ORDER } from "./quoteLogic.js";

// Jobs module (Inventory 086): jobs created from confirmed quotes, planned timeline, cost booking, Genesis sales invoices.
// Behind the flag `jobs_module` (Management sees it as a preview while SeaKnots job numbers still run).
export const JOB_STATUS = { PENDING_ALLOCATION: ["Pending allocation", "#B7791F"], ALLOCATED: ["Allocated", "#1f6fb2"], IN_PROGRESS: ["In progress", "#2E7D5B"], COMPLETED: ["Completed", "#8a8578"], CANCELLED: ["Cancelled", "#C53030"] };
export const INV_STATUS = { DRAFT: ["Draft", "#B7791F"], ISSUED: ["Issued", "#2E7D5B"], CANCELLED: ["Cancelled", "#C53030"] };
export const PLANNED_FIELDS = [["depotOut", "Depot out (planned)"], ["loading", "Loading"], ["portGateIn", "Port gate-in"], ["etd", "Vessel ETD"], ["eta", "Vessel ETA"], ["delivery", "Delivery"]];
export const PAY_STATUS = [["UNPAID", "Unpaid"], ["PARTIAL", "Partly paid"], ["PAID", "Paid"]];
const die = (r) => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
const clean = (row) => { const c = { ...row }; delete c.created_at; delete c.updated_at; Object.keys(c).forEach((k) => { if (c[k] === "") c[k] = null; }); return c; };

// ---- flag
export async function fetchFlags() { const rows = die(await supabase.from("app_flags").select("*")); return Object.fromEntries((rows || []).map((r) => [r.key, !!r.enabled])); }
export async function setFlag(key, enabled, actor) { return die(await supabase.from("app_flags").upsert({ key, enabled, updated_by: actor || null, updated_at: new Date().toISOString() }).select("*").single()); }

// ---- jobs
export async function fetchJobs() { return die(await supabase.from("jobs").select("*").order("created_at", { ascending: false })); }
export const nextJobNumber = (quoteId) => supabase.rpc("next_job_number", { p_quote_id: quoteId }).then(die);
export function snapshotOf(q, podRebates) {
  return { quoteNumber: q.quoteNumber || "", customer: q.customer || "", shipper: q.shipper || "", pol: q.pol || "", pod: q.pod || "", product: q.product || "", unNo: q.unNo || "", imoClass: q.imoClass || "", polAgent: q.polAgent || "", podAgent: q.podAgent || "",
    type: quoteTypeLabel(q), terms: q.terms || "", sellPerTankUsd: totalSell(q, podRebates) || 0, customerSellUsd: customerSellUsd(q) || 0, costPerTankUsd: totalCost(q) || 0,
    freeTimePOL: q.freeTimePOL, freeTimePOD: q.freeTimePOD, transitTime: q.transitTime, sellCurrency: q.sellCurrency || "USD", takenAt: new Date().toISOString() };
}
export async function createJob({ quote, jobNumber, tanksRequired, podRebates, notes, source = "APP", customer, type, pol, pod, product }) {
  // quote optional: a SeaKnots job registered before its quote is in the app carries only what was typed
  const snap = quote ? snapshotOf(quote, podRebates) : { customer: customer || "", pol: pol || "", pod: pod || "", product: product || "", type: type || "Export", takenAt: null };
  const row = { job_number: jobNumber, quote_id: quote ? quote.id : null, tanks_required: Math.max(1, Number(tanksRequired) || 1), customer: (quote && quote.customer) || customer || null, snapshot: snap, notes: notes || null, source };
  const r = await supabase.from("jobs").insert(row).select("*").single();
  if (r.error) { if (/jobs_number_uidx|duplicate/i.test(r.error.message)) throw new Error(`Job ${jobNumber} already exists.`); throw new Error(r.error.message); }
  return r.data;
}
// open jobs for pickers (allocation): number, customer, lane, source
export async function fetchOpenJobs() {
  return die(await supabase.from("jobs").select("id, job_number, customer, snapshot, source, status, quote_id, tanks_required, tanks_allocated").not("status", "in", "(COMPLETED,CANCELLED)").order("created_at", { ascending: false }));
}
// A SeaKnots job number typed at allocation that the jobs list does not know yet: register it so the job page, cost
// booking and invoicing can pick it up (Alex: "till our new app is completely live, use the SeaKnots job here too").
// Best effort - a duplicate or a permission error is swallowed; the allocation itself is already saved.
export async function registerSeaknotsJob({ jobNumber, customer, type, pol, pod, tanksRequired = 1 }) {
  const jn = String(jobNumber || "").trim().toUpperCase(); if (!jn) return null;
  const ex = die(await supabase.from("jobs").select("id").eq("job_number", jn).maybeSingle());
  if (ex) return ex;
  try { return await createJob({ jobNumber: jn, tanksRequired, source: "SEAKNOTS", customer, type, pol, pod }); } catch (e) { return null; }
}
// counts for the Jobs section (sidebar / Home): open = not financially closed; ops / fin = awaiting that closing
export async function fetchJobCounts() {
  const rows = die(await supabase.from("jobs").select("status, ops_closed_at, fin_closed_at").neq("status", "CANCELLED").is("fin_closed_at", null));
  const r = rows || [];
  return { open: r.length, ops: r.filter((j) => j.status === "COMPLETED" && !j.ops_closed_at).length, fin: r.filter((j) => j.ops_closed_at && !j.fin_closed_at).length };
}
// ---- job closing (Inventory 119): operational (tanks back and ready) then financial (costs booked, invoices raised)
export const jobClosingCheck = (jobNumber) => supabase.rpc("job_closing_check", { p_job_number: jobNumber }).then(die);
export const closeJob = (jobNumber, kind, note, force = false) => supabase.rpc("job_close", { p_job_number: jobNumber, p_kind: kind, p_note: note || null, p_force: !!force }).then(die);
export const reopenJob = (jobNumber, kind, note) => supabase.rpc("job_reopen", { p_job_number: jobNumber, p_kind: kind, p_note: note || null }).then(die);
export async function fetchJobClosers() { return die(await supabase.from("job_closers").select("*").order("kind").order("name")); }
export async function addJobCloser(email, kind, name, actor) { return die(await supabase.from("job_closers").upsert({ email: String(email || "").trim().toLowerCase(), kind, name: name || null, added_by: actor || null }).select("*").single()); }
export async function removeJobCloser(email, kind) { die(await supabase.from("job_closers").delete().eq("email", email).eq("kind", kind)); }
export async function updateJob(id, patch) { return die(await supabase.from("jobs").update(clean(patch)).eq("id", id).select("*").single()); }
export async function deleteJob(id) { die(await supabase.from("jobs").delete().eq("id", id)); }
export const importJobs = (rows) => supabase.rpc("import_jobs", { p_rows: rows }).then(die);

// Inventory facts for one job: tanks (status, depot out, arrival) + movements (depot out / empty in per tank)
export async function fetchJobFacts(jobNumber) {
  const [tanks, mv] = await Promise.all([fetchTanksForJob(jobNumber).catch(() => []), fetchJobTankMovements([jobNumber]).catch(() => ({}))]);
  return { tanks: tanks || [], movements: (mv && mv[jobNumber]) || [] };
}

// ---- cost booking
export async function fetchBookings(jobId) { return die(await supabase.from("job_cost_bookings").select("*").eq("job_id", jobId)); }
export async function saveBooking(row, actor) {
  const c = clean({ ...row, updated_by: actor || null, updated_at: new Date().toISOString() });
  if (c.id) { const id = c.id; delete c.id; return die(await supabase.from("job_cost_bookings").update(c).eq("id", id).select("*").single()); }
  delete c.id; return die(await supabase.from("job_cost_bookings").insert(c).select("*").single());
}
export async function deleteBooking(id) { die(await supabase.from("job_cost_bookings").delete().eq("id", id)); }
// the quote's cost lines (the rows an operator books actual costs against)
export function quoteCostLines(q) {
  const out = [];
  COST_SECTION_ORDER.forEach((sec) => (q.costs && q.costs[sec] ? q.costs[sec] : []).forEach((it) => { if (it.amount !== "" && it.amount !== null && Number(it.amount) !== 0) out.push({ id: it.id, section: sec, sectionTitle: COST_SECTIONS[sec].title, label: it.label, vendor: it.vendor, amount: Number(it.amount) || 0, currency: it.currency || "USD", basis: it.basis || "TANK" }); }));
  return out;
}

// ---- sales invoices
export async function fetchSalesInvoices(jobId) { let q = supabase.from("sales_invoices").select("*").order("created_at", { ascending: false }); if (jobId) q = q.eq("job_id", jobId); return die(await q); }
export const nextInvoiceNumber = (jobId) => supabase.rpc("next_invoice_number", { p_job: jobId }).then(die);
export async function saveSalesInvoice(row) {
  const c = clean(row); delete c.issued_at; delete c.issued_by; delete c.subtotal; delete c.vat_amount; delete c.total; delete c.created_by;
  if (c.id) { const id = c.id; delete c.id; return die(await supabase.from("sales_invoices").update(c).eq("id", id).select("*").single()); }
  delete c.id; return die(await supabase.from("sales_invoices").insert(c).select("*").single());
}
export async function deleteSalesInvoice(id) { die(await supabase.from("sales_invoices").delete().eq("id", id)); }
// Issue: lock it and record it in the invoice control (job_invoices) so the sailing-date gate, BL finalise and the
// Invoices report see Genesis's own invoice like any other.
export async function issueSalesInvoice(inv, job, quote, podRebates, tankCount) {
  const amount = Number(inv.total) || Number(inv.subtotal) || 0;
  const expected = quote ? expectedFor(quote, inv.component || "FREIGHT", { tankCount: tankCount || job.tanks_required || 0, podRebates }) : null;
  const recorded = quote ? await saveInvoice({ quote, jobNumber: job.job_number, component: inv.component || "FREIGHT", invoiceNo: inv.invoice_number, invoiceDate: inv.invoice_date, currency: inv.currency, amount, tankCount: tankCount || job.tanks_required, expected, lines: (inv.lines || []).map((l) => ({ description: l.description, amount: Number(l.amount || (Number(l.qty) || 1) * (Number(l.rate) || 0)) })), remarks: `Genesis sales invoice ${inv.invoice_number}` }) : null;
  return die(await supabase.from("sales_invoices").update({ status: "ISSUED", job_invoice_id: recorded ? recorded.id : null }).eq("id", inv.id).select("*").single());
}
export async function cancelSalesInvoice(inv) { return die(await supabase.from("sales_invoices").update({ status: "CANCELLED" }).eq("id", inv.id).select("*").single()); }

// ---- printable invoice (same layout family as the quotation; opens in ReportPreview)
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function lineAmount(l) { return l.amount !== "" && l.amount !== null && l.amount !== undefined ? Number(l.amount) || 0 : (Number(l.qty) || 1) * (Number(l.rate) || 0); }
export function buildSalesInvoiceHTML(inv, job, tankNumbers = []) {
  const s = job.snapshot || {};
  const rows = (inv.lines || []).map((l, i) => `<tr><td class="c">${i + 1}</td><td>${esc(l.description)}</td><td class="c">${esc(l.qty || 1)}</td><td class="r">${fmt(Number(l.rate) || lineAmount(l))}</td><td class="r">${fmt(lineAmount(l))}</td></tr>`).join("");
  const sub = (inv.lines || []).reduce((a, l) => a + lineAmount(l), 0), vat = sub * (Number(inv.vat_pct) || 0) / 100;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(inv.invoice_number)}</title><style>
  @page { size: A4; margin: 16mm; } body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #231E1E; margin: 0; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #F09128; padding-bottom: 10px; margin-bottom: 14px; }
  .co { font-size: 16px; font-weight: 800; } .sm { font-size: 10px; color: #555; line-height: 1.4; }
  .title { font-size: 22px; font-weight: 800; letter-spacing: .06em; text-align: right; } .status { text-align: right; font-size: 10px; color: ${inv.status === "ISSUED" ? "#2E7D5B" : "#B7791F"}; font-weight: 700; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; } .box { border: 1px solid #ddd; border-radius: 4px; padding: 8px 10px; } .box b { display: block; font-size: 9px; color: #888; letter-spacing: .06em; margin-bottom: 3px; }
  table { border-collapse: collapse; width: 100%; } th { background: #231E1E; color: #fff; font-size: 10px; padding: 6px 8px; text-align: left; } td { border-bottom: 1px solid #e5e5e5; padding: 6px 8px; } .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  tfoot td { border: none; font-weight: 700; } .tot td { font-size: 13px; border-top: 2px solid #231E1E; }
  .foot { margin-top: 18px; font-size: 10px; color: #555; } .draft { position: fixed; top: 40%; left: 20%; font-size: 70px; color: rgba(200,0,0,.12); transform: rotate(-25deg); font-weight: 800; }
  </style></head><body>
  ${inv.status !== "ISSUED" ? '<div class="draft">DRAFT</div>' : ""}
  <div class="head"><div><div class="co">GENESIS CHEMICAL TANK CONTAINERS LLC</div><div class="sm">API World Tower 2304, Sheikh Zayed Road, Dubai, United Arab Emirates</div></div>
    <div><div class="title">${inv.status === "ISSUED" ? "TAX INVOICE" : "PROFORMA INVOICE"}</div><div class="status">${esc(inv.invoice_number)} &middot; ${esc(inv.status)}</div></div></div>
  <div class="grid">
    <div class="box"><b>BILL TO</b>${esc(inv.billing_party || s.customer)}${inv.billing_address ? "<br/>" + esc(inv.billing_address).replace(/\n/g, "<br/>") : ""}${inv.billing_trn ? "<br/>TRN " + esc(inv.billing_trn) : ""}</div>
    <div class="box"><b>INVOICE</b>No: ${esc(inv.invoice_number)}<br/>Date: ${esc(inv.invoice_date || "")}${inv.due_date ? "<br/>Due: " + esc(inv.due_date) : ""}<br/>Currency: ${esc(inv.currency || "USD")}${inv.payment_terms ? "<br/>Terms: " + esc(inv.payment_terms) : ""}</div>
    <div class="box"><b>JOB</b>${esc(job.job_number)}${s.quoteNumber ? " &middot; quote " + esc(s.quoteNumber) : ""}<br/>${esc(s.pol || "")} &rarr; ${esc(s.pod || "")}${s.product ? "<br/>" + esc(s.product) : ""}${s.type ? " &middot; " + esc(s.type) : ""}</div>
    <div class="box"><b>TANKS (${tankNumbers.length || job.tanks_required || 0})</b>${tankNumbers.length ? esc(tankNumbers.join(", ")) : "as per job"}</div>
  </div>
  <table><thead><tr><th class="c" style="width:30px">#</th><th>Description</th><th class="c" style="width:50px">Qty</th><th class="r" style="width:90px">Rate</th><th class="r" style="width:100px">Amount (${esc(inv.currency || "USD")})</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="5" class="c">No lines</td></tr>'}</tbody>
  <tfoot><tr><td colspan="4" class="r">Subtotal</td><td class="r">${fmt(sub)}</td></tr>${Number(inv.vat_pct) ? `<tr><td colspan="4" class="r">VAT ${esc(inv.vat_pct)}%</td><td class="r">${fmt(vat)}</td></tr>` : ""}<tr class="tot"><td colspan="4" class="r">TOTAL ${esc(inv.currency || "USD")}</td><td class="r">${fmt(sub + vat)}</td></tr></tfoot></table>
  ${inv.remarks ? `<div class="foot"><b>Remarks:</b> ${esc(inv.remarks).replace(/\n/g, "<br/>")}</div>` : ""}
  <div class="foot">Please quote the invoice number on your payment. Bank details as per the agreement.</div>
  </body></html>`;
}

// ---- Invoicing (Finance) page: payments + receivables (Inventory 088)
export async function recordPayment(invId, { paid_amount, paid_date, payment_ref, payment_notes }) {
  return die(await supabase.from("sales_invoices").update({ paid_amount: Number(paid_amount) || 0, paid_date: paid_date || null, payment_ref: payment_ref || null, payment_notes: payment_notes || null }).eq("id", invId).select("*").single());
}
export const fetchReceivables = () => supabase.rpc("receivables_summary").then(die);
// ---- vendor invoice -> cost lines (Alex: "upload vendor invoice, automatically match the costs and update")
// Each printed charge line is matched to the cost-sheet line it most likely settles: the head's keywords (HEAD_KEYWORDS, the
// same list the customer-invoice check uses) or the words of the label, with the origin / destination guard, a bonus when the
// cost line names the same vendor, and a bonus when the amount sits near the quoted job figure. One cost line per invoice
// line; a line nothing fits is offered as an extra cost. Everything is suggested only - the operator confirms in the review.
const DEST_RE = /\b(dest|destination|pod|discharge|import|delivery)\b/, ORIG_RE = /\b(origin|pol|loading|export|pick ?up)\b/;
const STOP = new Set(["charge", "charges", "cost", "fee", "fees", "for", "of", "the", "and", "per", "tank", "origin", "destination"]);
function keywordsFor(line) {
  const kws = [...(HEAD_KEYWORDS[line.label] || [])];
  const words = norm(line.label).split(" ").filter((w) => w.length > 2 && !STOP.has(w));
  return { kws, words };
}
export function matchVendorLines(extracted, lines, bookings, tankCount, vendorName) {
  const vendorN = norm(vendorName);
  const used = new Set();
  const rows = (extracted || []).map((ex) => {
    const ln = norm(ex.description);
    const scored = lines.map((l) => {
      const { kws, words } = keywordsFor(l);
      let score = 0;
      if (kws.some((k) => ln.includes(k))) score += 10;
      const hit = words.filter((w) => ln.includes(w)).length;
      if (hit) score += 4 * hit / Math.max(1, words.length);
      if (score < 4) return null;                    // the words must carry the match; bonuses and penalties only rank
      const base = score;
      if (/origin/i.test(l.label) && DEST_RE.test(ln) && !ORIG_RE.test(ln)) return null;
      if (/destination|delivery/i.test(l.label) && ORIG_RE.test(ln) && !DEST_RE.test(ln)) return null;
      if (vendorN && l.vendor && (norm(l.vendor).includes(vendorN) || vendorN.includes(norm(l.vendor)))) score += 3;
      const quotedJob = l.basis === "TANK" ? l.amount * (tankCount || 1) : l.amount;
      if (quotedJob > 0 && ex.amount > 0 && Math.abs(ex.amount - quotedJob) / quotedJob <= 0.15) score += 2;
      const b = bookings.find((x) => x.cost_item_id === l.id);
      if (b && b.actual_amount) score -= 1;         // prefer a line not yet booked
      if (used.has(l.id)) score -= 6;
      return { l, score, base };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (best) { used.add(best.l.id); return { ...ex, lineId: best.l.id, confidence: best.base >= 10 ? "high" : "low" }; }
    return { ...ex, lineId: null, confidence: "none" };
  });
  return rows;
}
export async function fetchAllBookings() { return die(await supabase.from("job_cost_bookings").select("job_id, cost_item_id, actual_amount")); }
