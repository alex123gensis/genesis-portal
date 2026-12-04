import { supabase } from "../supabaseClient.js";
import { customerSellUsd, podRebateFor, toUsd, sellCurrency, normCurrency, isLease, isRepo, onHireCharge, offHireCharge, leaseAccruedRevenue, leaseRateDaily, num, COST_SECTIONS, COST_SECTION_ORDER } from "./quoteLogic.js";
import { fetchTanksForJob } from "./quotesApi.js";
import { getCurrentUser } from "./authApi.js";

// Invoice control (Alex, 6 Nov 2026; Quotes migrations 044 + 047).
//
// A job is billed in COMPONENTS - the sell-rate attributes of its quote:
//   export / managed : FREIGHT per tank (required), DEMURRAGE_POL / DEMURRAGE_POD per tank per day (only when accrued)
//   lease            : LEASE_RENT per tank per day (required, invoiced monthly -> many invoices), ON_HIRE / OFF_HIRE
//                      per tank (required when the quote charges them)
//   any              : OTHER (never required)
// Every invoice is its own row tagged with the component it bills; the expected amount is the quote's rate for
// that component (USD) x tanks (x days). Each invoice is MATCHED within the tolerance or MISMATCH, either way.
// The job's status (job_invoice_rollup / get_job_invoices in SQL, rollupStatus() here for the same rule):
//   NONE -> no invoice at all; MISMATCH -> a component billed ABOVE the quote; PARTIAL -> something billed but a
//   component is short of the quote or a required one is still open; FULL -> every required component billed in
//   full; WAIVED -> required components covered by waivers only. (048: a short invoice is partial, not a mismatch.)
export const MATCH_TOLERANCE_PCT = 1;   // 1 % either way counts as matched
export const INVOICE_BUCKET = "job-invoices";

export const COMPONENTS = {
  FREIGHT: { label: "Freight (sell per tank, to the customer)", basis: "TANK" },
  POD_REBATE: { label: "POD rebate (to the agent at POD, at arrival)", basis: "TANK" },
  DEMURRAGE_POL: { label: "Demurrage at POL", basis: "DAY" },
  DEMURRAGE_POD: { label: "Demurrage at POD", basis: "DAY" },
  LEASE_RENT: { label: "Lease rent", basis: "DAY" },
  ON_HIRE: { label: "On-hire charge", basis: "TANK" },
  OFF_HIRE: { label: "Off-hire charge", basis: "TANK" },
  OTHER: { label: "Other charges", basis: "LUMP" },
};
export const componentLabel = (k) => (COMPONENTS[k] ? COMPONENTS[k].label : k);

export const JOB_STATUS = {
  NONE: { label: "No invoice", bg: "#C53030" }, PARTIAL: { label: "Partially invoiced", bg: "#B7791F" },
  FULL: { label: "Fully invoiced", bg: "#2E7D5B" }, MISMATCH: { label: "Mismatch", bg: "#9B2C2C" }, WAIVED: { label: "Waived", bg: "#8a8578" },
};

// The components a quote can bill, with the per-tank (per-day) USD rate and whether the job is not fully
// invoiced until this one is billed. Same rule as quote_required_components() in SQL.
// podRebates = the POD rebate table (App state): the rebate is part of the quote's sell and is invoiced to the
// agent at the port of discharge when the tanks arrive (Alex, 6 Nov: "the amount to be invoiced is pod rebate as per quote").
export function componentsFor(quote, podRebates) {
  if (!quote || isRepo(quote)) return [];
  if (isLease(quote)) {
    const oh = onHireCharge(quote), off = offHireCharge(quote);
    return [
      { key: "LEASE_RENT", ...COMPONENTS.LEASE_RENT, rateUsd: leaseRateDaily(quote), required: true },
      { key: "ON_HIRE", ...COMPONENTS.ON_HIRE, rateUsd: oh, required: oh > 0 },
      { key: "OFF_HIRE", ...COMPONENTS.OFF_HIRE, rateUsd: off, required: off > 0 },
      { key: "OTHER", ...COMPONENTS.OTHER, rateUsd: 0, required: false },
    ];
  }
  const rebate = podRebateFor(quote, podRebates || {});
  return [
    { key: "FREIGHT", ...COMPONENTS.FREIGHT, rateUsd: customerSellUsd(quote), required: true },
    { key: "POD_REBATE", ...COMPONENTS.POD_REBATE, rateUsd: rebate, required: rebate > 0 },
    { key: "DEMURRAGE_POL", ...COMPONENTS.DEMURRAGE_POL, rateUsd: num(quote.demurrageRatePOL) /* demurrage rates are always USD */, required: false },
    { key: "DEMURRAGE_POD", ...COMPONENTS.DEMURRAGE_POD, rateUsd: num(quote.demurrageRatePOD), required: false },
    { key: "OTHER", ...COMPONENTS.OTHER, rateUsd: 0, required: false },
  ];
}
export const requiredComponents = (quote, podRebates) => componentsFor(quote, podRebates).filter((c) => c.required).map((c) => c.key);

const rowToInvoice = (r) => ({
  id: r.id, quoteId: r.quote_id, jobNumber: r.job_number, component: r.component || "FREIGHT",
  invoiceNo: r.invoice_no || "", invoiceDate: r.invoice_date || "",
  currency: r.currency || "USD", amount: r.amount ?? "", amountUsd: r.amount_usd, tankCount: r.tank_count, days: r.days ?? "",
  periodFrom: r.period_from || "", periodTo: r.period_to || "", rateUsd: r.rate_usd,
  expectedPerTankUsd: r.expected_per_tank_usd, expectedTotalUsd: r.expected_total_usd, varianceUsd: r.variance_usd, variancePct: r.variance_pct,
  status: r.status, fileUrl: r.file_url || "", fileName: r.file_name || "", remarks: r.remarks || "", uploadedBy: r.uploaded_by || "", updatedAt: r.updated_at, createdAt: r.created_at,
  lines: Array.isArray(r.lines) ? r.lines : [],
});

// ---- cost heads (049): which of the quote's heads has been billed ----
// The quote costs an export under fixed heads (COST_SECTIONS); Genesis bills the customer under the same names.
// An invoice keeps its printed lines; a head counts as billed when one of its keywords appears on a line of any
// invoice for the job. "Still to invoice" then names the heads the quote carries (amount > 0) that no line covers.
export const HEAD_KEYWORDS = {
  "Depot Lift Out": ["lift out", "lift-out", "liftout", "depot out"],
  "Trucking Origin": ["trucking", "transport origin", "haulage", "inland origin", "trailer", "transport", "truck"],
  "Fuel Surcharge": ["fuel", "baf", "bunker"],
  "Agency Fee Origin": ["agency origin", "agency fee origin", "agency pol", "origin agency"],
  "Customs Clearance Charges Origin": ["customs origin", "clearance origin", "export clearance", "customs pol", "export customs"],
  "Ocean Freight / Slot Cost": ["ocean freight", "sea freight", "slot", "freight"],
  "IMO Surcharge": ["imo", "haz surcharge", "dg surcharge", "hazardous"],
  "Peak Season Surcharge": ["peak season", "pss"],
  "Terminal Handling Charge Origin": ["thc origin", "othc", "terminal handling origin", "thc pol", "origin thc", "terminal handling charge"],
  "Terminal Handling Fee Destination": ["thc destination", "dthc", "terminal handling destination", "thc pod", "destination thc", "terminal handling fee"],
  "Bill of Lading Fee": ["bill of lading", "b/l fee", "bl fee", "b/l charge", "bl charge"],
  "Documentation Charge": ["documentation", "doc fee", "doc charge", "docs"],
  "Customs Clearance Destination": ["customs destination", "clearance destination", "import clearance", "customs pod", "import customs"],
  "Transportation for Delivery": ["delivery", "transport destination", "trucking destination", "inland destination", "transport", "truck"],
  "Depot Lift In": ["lift in", "lift-in", "liftin", "depot in"],
  "Cleaning Cost": ["cleaning"],
  "Agency Fee Destination": ["agency destination", "agency fee destination", "agency pod", "destination agency"],
};
export const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9/ ]+/g, " ").replace(/\s+/g, " ").trim();
// the quote's heads with an amount, per tank in USD (export / managed only)
export function quoteHeads(quote) {
  if (!quote || isLease(quote) || isRepo(quote) || !quote.costs) return [];
  const out = [];
  COST_SECTION_ORDER.forEach((sec) => (quote.costs[sec] || []).forEach((it) => {
    const usd = toUsd(quote, it.amount, it.currency || "USD");
    if (usd > 0 && it.label && !/any other/i.test(it.label)) out.push({ label: it.label, section: COST_SECTIONS[sec].title, usdPerTank: usd, keywords: HEAD_KEYWORDS[it.label] || [norm(it.label)] });
  }));
  return out;
}
// heads billed / still open, from the lines of the job's (non-waived) invoices
export function matchHeads(quote, invoices) {
  const heads = quoteHeads(quote);
  if (!heads.length) return { heads: [], billed: [], open: [], hasLines: false };
  const lines = (invoices || []).filter((i) => i.status !== "WAIVED").flatMap((i) => i.lines || []).map((l) => norm(l.description));
  const hasLines = lines.length > 0;
  // longest keyword first so "thc destination" is not swallowed by "freight"-type generic words
  const DEST = /\b(dest|destination|pod|discharge|import|delivery)\b/, ORIG = /\b(origin|pol|loading|export|pick ?up)\b/;
  const fits = (h, ln) => {
    if (!h.keywords.some((k) => ln.includes(k))) return false;
    if (/origin/i.test(h.label) && DEST.test(ln) && !ORIG.test(ln)) return false;       // "THC destination" is not the origin head
    if (/destination|delivery/i.test(h.label) && ORIG.test(ln) && !DEST.test(ln)) return false;
    return true;
  };
  const tagged = heads.map((h) => ({ ...h, billed: lines.some((ln) => fits(h, ln)) }));
  return { heads: tagged, billed: tagged.filter((h) => h.billed), open: tagged.filter((h) => !h.billed), hasLines };
}
export const parseLinesText = (text) => String(text || "").split(/\n/).map((ln) => ln.trim()).filter(Boolean).map((ln) => {
  const m = ln.match(/^(.*?)[\s:=-]+([\d,]+(?:\.\d+)?)\s*$/);
  return m ? { description: m[1].trim(), amount: Number(m[2].replace(/,/g, "")) || 0 } : { description: ln, amount: 0 };
});
export const linesToText = (lines) => (lines || []).map((l) => `${l.description}${l.amount ? `  ${l.amount}` : ""}`).join("\n");

export async function fetchInvoicesForJob(jobNumber) {
  const jn = String(jobNumber || "").trim().toUpperCase();
  if (!jn) return [];
  const { data, error } = await supabase.from("job_invoices").select("*").eq("job_number", jn).order("invoice_date", { ascending: true, nullsFirst: false }).order("created_at");
  if (error) throw error;
  return (data || []).map(rowToInvoice);
}

export async function fetchAllInvoices() {
  const { data, error } = await supabase.from("job_invoices").select("*");
  if (error) throw error;
  return (data || []).map(rowToInvoice);
}

// Job status from its invoice rows - the same rule as job_invoice_rollup() in SQL (047/048).
// Per component: billed = sum of its invoices (USD); expected = rate x tanks once for per-tank items, the sum of
// each invoice's own expectation for per-day items. Billed below expected = SHORT (partial, balance still to
// invoice); above = OVER (mismatch); within the tolerance = FULL.
export function rollupDetail(quote, invoices, podRebates) {
  const rows = invoices || [];
  const tol = MATCH_TOLERANCE_PCT / 100;
  const byComp = {};
  rows.forEach((i) => {
    const c = byComp[i.component] || (byComp[i.component] = { component: i.component, n: 0, billed: 0, expected: 0, waived: false, maxExpected: 0 });
    if (i.status === "WAIVED") { c.waived = true; return; }
    c.n += 1; c.billed += Number(i.amountUsd) || 0;
    const e = Number(i.expectedTotalUsd) || 0;
    c.expected += e; c.maxExpected = Math.max(c.maxExpected, e);
  });
  const comps = Object.values(byComp).map((c) => {
    const expected = ["FREIGHT", "POD_REBATE", "ON_HIRE", "OFF_HIRE"].includes(c.component) ? c.maxExpected : c.expected;
    const state = c.n === 0 ? "WAIVED" : expected <= 0 ? "FULL" : c.billed > expected * (1 + tol) ? "OVER" : c.billed < expected * (1 - tol) ? "SHORT" : "FULL";
    return { ...c, expected, state, balance: state === "SHORT" ? expected - c.billed : 0 };
  });
  const covered = new Set(comps.map((c) => c.component));
  const req = requiredComponents(quote, podRebates);
  const real = comps.reduce((s, c) => s + c.n, 0);
  let status;
  if (!rows.length) status = "NONE";
  else if (comps.some((c) => c.state === "OVER")) status = "MISMATCH";
  else if (comps.some((c) => c.state === "SHORT")) status = "PARTIAL";
  else if (req.every((k) => covered.has(k))) status = real ? "FULL" : "WAIVED";
  else status = "PARTIAL";
  return { status, comps, covered, required: req, invoiceCount: real, shortUsd: comps.reduce((s, c) => s + c.balance, 0),
    invoicedUsd: comps.reduce((s, c) => s + c.billed, 0), expectedUsd: comps.reduce((s, c) => s + c.expected, 0), mismatch: comps.some((c) => c.state === "OVER") };
}
export const rollupStatus = (quote, invoices, podRebates) => rollupDetail(quote, invoices, podRebates).status;

export async function fetchTankCount(jobNumber, fallbackCount = 0) {
  let count = 0;
  try { count = (await fetchTanksForJob(jobNumber)).length; } catch { count = 0; }
  return count || fallbackCount || 0;
}

// Expected amount for one invoice: rate x tanks (x days for per-day components); OTHER has no expectation.
export function expectedFor(quote, componentKey, { tankCount = 0, days = 0, podRebates } = {}) {
  const c = componentsFor(quote, podRebates).find((x) => x.key === componentKey);
  if (!c) return { rateUsd: 0, totalUsd: null, basis: "LUMP" };
  if (c.basis === "LUMP") return { rateUsd: 0, totalUsd: null, basis: c.basis };
  if (c.basis === "DAY") {
    const d = num(days);
    // lease rent follows the slabs when the quote has them; demurrage is a flat daily rate
    const perTank = componentKey === "LEASE_RENT" ? leaseAccruedRevenue(quote, d) : c.rateUsd * d;
    return { rateUsd: c.rateUsd, totalUsd: perTank * num(tankCount), basis: c.basis };
  }
  return { rateUsd: c.rateUsd, totalUsd: c.rateUsd * num(tankCount), basis: c.basis };
}

export function matchInvoice({ amount, currency, quote, expectedTotalUsd }) {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { status: "PENDING", amountUsd: null, varianceUsd: null, variancePct: null };
  const amountUsd = toUsd(quote, amt, normCurrency(currency));
  if (expectedTotalUsd === null || expectedTotalUsd === undefined) return { status: "MATCHED", amountUsd, varianceUsd: null, variancePct: null }; // OTHER: nothing to compare with
  const varianceUsd = amountUsd - (expectedTotalUsd || 0);
  const variancePct = expectedTotalUsd ? (varianceUsd / expectedTotalUsd) * 100 : null;
  // below the quote = PARTIAL (the balance is still to invoice); above = MISMATCH (Alex, 6 Nov)
  const status = expectedTotalUsd && Math.abs(variancePct) <= MATCH_TOLERANCE_PCT ? "MATCHED" : varianceUsd < 0 ? "PARTIAL" : "MISMATCH";
  return { status, amountUsd, varianceUsd, variancePct };
}

export async function uploadInvoiceFile(jobNumber, file, folder = "") {
  const path = `${folder ? folder + "/" : ""}${String(jobNumber).trim().toUpperCase()}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const { error } = await supabase.storage.from(INVOICE_BUCKET).upload(path, file, { upsert: true });
  if (error) throw error;
  return supabase.storage.from(INVOICE_BUCKET).getPublicUrl(path).data.publicUrl;
}

// Insert a new invoice row, or update the one with `id`.
export async function saveInvoice({ id, quote, jobNumber, component, invoiceNo, invoiceDate, currency, amount, days, periodFrom, periodTo, fileUrl, fileName, remarks, tankCount, expected, lines, status: forcedStatus }) {
  const user = await getCurrentUser().catch(() => null);
  const m = matchInvoice({ amount, currency, quote, expectedTotalUsd: expected ? expected.totalUsd : null });
  const row = {
    quote_id: quote.id, job_number: String(jobNumber).trim().toUpperCase(), component: component || "FREIGHT",
    invoice_no: invoiceNo ? String(invoiceNo).trim() : null, invoice_date: invoiceDate || null, currency: normCurrency(currency),
    amount: amount === "" || amount === null || amount === undefined ? null : Number(amount), amount_usd: m.amountUsd,
    days: days === "" || days === null || days === undefined ? null : Number(days), period_from: periodFrom || null, period_to: periodTo || null,
    tank_count: tankCount || null, rate_usd: expected ? expected.rateUsd : null, expected_per_tank_usd: expected ? expected.rateUsd : null,
    expected_total_usd: expected ? expected.totalUsd : null, variance_usd: m.varianceUsd, variance_pct: m.variancePct,
    status: forcedStatus || m.status, file_url: fileUrl || null, file_name: fileName || null, remarks: remarks || null,
    uploaded_by: user && user.email ? user.email : null,
    lines: Array.isArray(lines) && lines.length ? lines : null,
  };
  const q = id ? supabase.from("job_invoices").update(row).eq("id", id).select("*").single() : supabase.from("job_invoices").insert(row).select("*").single();
  const { data, error } = await q;
  if (error) {
    if (/duplicate|unique/i.test(error.message || "")) throw new Error(`Invoice ${row.invoice_no || ""} is already recorded for ${componentLabel(row.component)} on this job.`);
    throw error;
  }
  return rowToInvoice(data);
}

// "This component will not be invoiced" (needs a reason) - counts as covered, not as billed.
export async function waiveComponent({ quote, jobNumber, component, remarks }) {
  return saveInvoice({ quote, jobNumber, component, currency: "USD", amount: "", remarks, status: "WAIVED" });
}

export async function deleteInvoice(id) {
  const { error } = await supabase.from("job_invoices").delete().eq("id", id);
  if (error) throw error;
}

// Ask the server to read the invoice PDF / image (api/extract-invoice.js, Claude).
export async function extractInvoice(file, kind = "invoice") {
  const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onerror = () => rej(new Error("Could not read the file")); fr.onload = () => res(fr.result); fr.readAsDataURL(file); });
  const { data } = await supabase.auth.getSession();
  const token = data && data.session ? data.session.access_token : "";
  const r = await fetch("/api/extract-invoice", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ file: dataUrl, name: file.name, kind }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Extraction failed (${r.status})`);
  return j; // { invoiceNo, invoiceDate, currency, amount, customer, jobNumbers[], component?, days?, periodFrom?, periodTo? }
}
