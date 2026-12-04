import {
  isLease, num, fmt, sellCurrency, fromUsd, toUsd, normCurrency,
  leaseHasSlabs, leaseSlabs, leaseRateDaily, onHireCharge, offHireCharge,
} from "./quoteLogic.js";
import { slabLabel } from "./leaseSlabs.js";
import genesisLogo from "../assets/genesis-logo.png";

// The Lease Agreement — what a LEASE quote sends the customer instead of a
// Confirmation of Quotation (Alex's draft "UAFL - LEASE AGREEMENT - 11th
// September", 22 Sep). The wording is the draft's, clause for clause; the
// red-ink values in the draft come from the quote. One model, two renderers
// (HTML for preview / PDF, .docx for editing) so they can't drift.
//
// From the quote: date, lessee name + address, tank type, capacity, steam
// heating, tank numbers (typed, or filled from the linked jobs), rental
// rate (flat or slab-wise), on-hire / off-hire and every per-tank charge
// line (e.g. Cleaning Charges), return depot, minimum lease period,
// payment terms, cleaning-days allowance, the cargo and its use. Money
// prints in the quote's sell currency.

export const LESSOR = {
  name: "Genesis Chemical Tanks LLC",
  lines: ["API World Towers, 12th Floor", "Office No 1204", "Opposite to Trade Centre Metro Station", "Dubai"],
  signatory: "Alex Thomas",
  signatoryTitle: "Director & Co - Founder",
};
export const LEASE_DEFAULTS = {
  minLeaseDays: 90,
  cleaningDays: 5,
  leaseUse: "static storage",
  paymentTerms: "90 Days rental payment in advance prior to the release of the tanks.",
  tankNumbers: "To be added by appendix.",
};
const INSURANCE_LIABILITY = "US$ 5,000,000 (Five Million)";
const INSURANCE_DEDUCTIBLE = "US$ 2000";

const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso || ""); };
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const cbm = (litres) => { const n = num(litres); if (!n) return ""; const c = n >= 1000 ? n / 1000 : n; return `${Number.isInteger(c) ? c : c.toFixed(1)}cbm`; };

export const leaseUseText = (q) => (q.leaseUse || LEASE_DEFAULTS.leaseUse).trim();
export const minLeaseDays = (q) => (num(q.minLeaseDays) > 0 ? Math.round(num(q.minLeaseDays)) : LEASE_DEFAULTS.minLeaseDays);
export const cleaningDays = (q) => (q.cleaningDays === "" || q.cleaningDays === null || q.cleaningDays === undefined ? LEASE_DEFAULTS.cleaningDays : Math.max(0, Math.round(num(q.cleaningDays))));
export const paymentTermsText = (q) => (q.paymentTerms || "").trim() || `${minLeaseDays(q)} Days rental payment in advance prior to the release of the tanks.`;

// Rental rate sentence: "USD 15 per tank per day", or the slab list.
// Document currency: the sell currency unless the operator picked another for this print (q.docCurrency).
const docCur = (q) => normCurrency(q && q.docCurrency ? q.docCurrency : sellCurrency(q));
export function rentalRateText(q) {
  const cur = docCur(q);
  const m = (usd) => `${cur} ${fmt(fromUsd(q, usd, cur))}`;
  if (leaseHasSlabs(q)) {
    const slabs = leaseSlabs(q);
    const parts = slabs.map((s, i) => {
      const start = i === 0 ? 1 : (slabs[i - 1].upTo || 0) + 1;
      return s.upTo === null ? `${m(s.rate)} per tank per day from day ${start} onwards` : `${m(s.rate)} per tank per day for days ${start} to ${s.upTo}`;
    });
    return `${parts.join(", ")} (counted per tank from the date it is picked up)`;
  }
  return `${m(leaseRateDaily(q))} per tank per day`;
}

// The model: header, numbered sections of paragraphs / key-value rows, signature.
export function leaseAgreementModel(q) {
  const cur = docCur(q);
  const money = (usd) => `${cur} ${fmt(fromUsd(q, usd, cur))}`;
  const lineMoney = (it) => money(toUsd(q, it.amount, it.currency || "USD"));
  const perTankLines = (q.leaseItems || []).filter((it) => (it.basis || "TANK") === "TANK" && (it.label || "").trim());
  const perDayLines = (q.leaseItems || []).filter((it) => (it.basis || "TANK") === "DAY" && (it.label || "").trim());
  const product = (q.product || "").trim();
  const un = (q.unNo || "").trim();
  const cargo = product ? `${product.toUpperCase()}${un ? `, UN No: ${un}` : ""}` : "the cargo declared by the Lessee";
  const tankType = (q.tankType || "T11").trim();
  const tankNumbers = (q.tankNumbers || "").trim() || LEASE_DEFAULTS.tankNumbers;
  const returnDepot = (q.returnDepot || q.pod || "").trim();
  const days = minLeaseDays(q);
  const clean = cleaningDays(q);

  const rentalRows = [
    ["Tank Rental", `${rentalRateText(q)} (The rental period will commence from the date the tank is picked up and will end upon the tank's arrival at the designated return depot${clean ? `, plus an additional ${clean} day${clean === 1 ? "" : "s"} allowed for cleaning` : ""})`],
    ...perDayLines.map((it) => [it.label, `${lineMoney(it)} per tank per day`]),
    ...perTankLines.map((it) => [it.label, `${lineMoney(it)} per tank`]),
    ["On-Hire Charges", `${money(onHireCharge(q))} per tank`],
    ["Off-Hire Charges", `${money(offHireCharge(q))} per tank`],
  ];

  const sections = [
    { title: "Equipment & Quantity", blocks: [{ kv: [
      ["Tank Type", tankType],
      ["Capacity", cbm(q.tankCapacity) || "—"],
      ["Steam Heating", q.steamHeating ? "Yes" : "No"],
      ["Tank Number (s)", tankNumbers],
    ] }] },
    { title: "Rental Rate & Payments", blocks: [{ lines: rentalRows }] },
    { title: "Lease Period", blocks: [{ lines: [
      ["Empty Return", returnDepot ? `${returnDepot} depot` : "—"],
      ["Minimum Lease Period", `${days} Days. In case of early termination, the minimum lease rental for the agreed period will still be applicable.`],
      ["Payment Terms", paymentTermsText(q)],
    ] }] },
    { title: "On Hire", blocks: [
      { p: "The tank container(s) will be delivered clean with a depot cleaning certificate, which states that they are clean and free from all previous cargo. The On Hire Survey, arranged by the Lessor on behalf of the Lessee (independent survey report for each tank container), will give a detailed summary of the internal and external condition of the tank container(s) and the condition of the steam tubes (where applicable)." },
      { p: "The On Hire Survey (independent survey) drawn up at the beginning of the lease, in which the condition of the tank container(s) is described, forms part of the contract." },
      { p: "The on-hire date will be the date that tank container(s) are collected from the depot." },
    ] },
    { title: "The Purpose of The Lease", blocks: [
      { p: `The Lessor understands from the Lessee, that the Tank container(s) are to be used for the ${leaseUseText(q)} of ${cargo}. The Lessor shall supply ${tankType} Tank container(s) with the tank barrel (cylinder), made of BS 316 grade (or equivalent) stainless steel under the assumption that the cargo to be loaded in the Tank container(s) is compatible with stainless steel. The Lessee shall be responsible for the cost of repairing any pitting / damage caused to the Tank container(s) by the cargo.` },
    ] },
    { title: "Off Hire", blocks: [
      { p: "The Tank container(s) must be returned in the same serviceable condition as when received by the Lessee and with a cleaning certificate that states that the interior and exterior and fittings are clean and free from all previous cargo. The cost of cleaning is for the Lessee account. In addition, the Lessee must provide, at their expense, an independent survey report which states the container and frame are free from all damage (with the exception of any damage that may have been present at the time of on-hire, as indicated on the on-hire survey) and that the steam tubes (if applicable) are in working order and good state of repair." },
      { p: "The Off-hire date will be the date that tank container(s), are clean with clean certificate, in same conditions as when on hired, ready for another lease." },
    ] },
    { title: "Damages", blocks: [
      { p: "It is the Lessee's responsibility to check the condition of the tank container(s) at On-hire and to satisfy themselves that the tank container(s) are clean and that they are suitable for the Lessee's intended purposes. Any anomalies must be reported to the Lessor immediately." },
      { p: "The costs for repairs, renewing or making good any corrosion, pitting, scratching, etching or any other damages on the interior or exterior of the tank container(s) shall be for the account of the Lessee. The tank containers shall remain on lease to the Lessee until all such repairs have been completed. Any existing interior or exterior damage to the Tank that is present prior to the commencement of the lease/on-hire date shall be excluded from the Lessee's responsibility. The Lessee shall inspect the Tank upon collection and provide photographic evidence of any pre-existing damage at the time of collection. Such damage must be notified and documented prior to or at the commencement of the lease/on-hire period; otherwise, the Lessee may be held responsible for any damage not reported and documented at that time." },
    ] },
    { title: "Third Party", blocks: [
      { p: "The Lessee shall not sub lease the tank container(s) to any third party without the Lessor's written consent." },
    ] },
    { title: "Insurance", blocks: [
      { p: `a) The Lessee shall at its own cost and expense maintain comprehensive general liability insurance including liability against claims for bodily injury or death and property damage and pollution cover in an amount not less than ${INSURANCE_LIABILITY} per individual occurrence.` },
      { p: `b) The Lessor shall at its own cost and expense maintain Container Damage insurance up to and including total loss with a deductible amount of ${INSURANCE_DEDUCTIBLE} per incident / accident which will be for the Lessee account.` },
      { p: `E.g.: In the event of an incident / accident resulting in damage to the container, the first ${INSURANCE_DEDUCTIBLE} of repair costs will be for Lessee's account and the balance will be covered by insurance. If the damage to the tank is obviously the result of more than one incident / accident, then the deductible will be ${INSURANCE_DEDUCTIBLE} per incident / accident per container.` },
      { p: "Thereafter repair costs would be covered by the above-mentioned insurance." },
    ] },
    { title: "Others", blocks: [
      { p: "The Lessee shall not alter the colours, marking or identification of the tank container(s) without the Lessor's written consent." },
      { p: "The rental rate shall remain in force notwithstanding any delay caused by force majeure, strikes, labour trouble, transportation difficulties or any other cause whatsoever beyond the control of the Lessor or Lessee. The Lessor shall not be deemed to have given any warranty, statutory or otherwise, as to the tank container(s) or as to their suitability for any purpose." },
      { p: "Any customs duties or other related duties/fees etc imposed by any authority during the time that the tank container(s) are under Lessee's custody will be borne by Lessee and not Lessor." },
    ] },
    { title: "Applicable Law", blocks: [
      { p: "Any dispute arising out of or in connection with this Agreement shall first be referred to good-faith negotiation between the parties for a period of 30 days, failing which it shall be referred to arbitration in accordance with the laws of the United Kingdom and in the jurisdiction of the English Courts." },
    ] },
  ];

  const date = dmy(q.quoteDate || todayIso());
  return {
    title: "LEASE AGREEMENT",
    date,
    lessor: LESSOR,
    lessee: { name: (q.customer || "").trim() || "—", lines: String(q.lesseeAddress || "").split("\n").map((l) => l.trim()).filter(Boolean) },
    sections,
    closing: "IN WITNESS WHEREOF, the parties each by its duly authorised officers, have duly executed and delivered this Lease Agreement, as of the date written below.",
    signature: { lessorName: LESSOR.name, signatory: (q.fromName || "").trim() || LESSOR.signatory, title: LESSOR.signatoryTitle, date },
    ref: q.quoteNumber || "",
  };
}

// ---- HTML (preview / print to PDF) ----
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildLeaseAgreementHTML(q) {
  const m = leaseAgreementModel(q);
  const block = (b) => {
    if (b.kv) return `<table class="kv">${b.kv.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="v">: ${esc(v)}</td></tr>`).join("")}</table>`;
    if (b.lines) return b.lines.map(([k, v]) => `<p class="line"><b>${esc(k)}:</b> ${esc(v)}</p>`).join("");
    return `<p>${esc(b.p)}</p>`;
  };
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Lease Agreement ${esc(m.ref || "Draft")}</title>
<style>
  @page { size: A4; margin: 2cm 2cm 2cm 2cm; }
  body { font-family: "Times New Roman", Times, serif; font-size: 11.5px; color: #000; margin: 0; line-height: 1.35; }
  .logo { text-align: center; margin-bottom: 8px; }
  .logo img { height: 70px; }
  h1 { text-align: center; font-size: 15px; letter-spacing: 0.04em; margin: 4px 0 12px; }
  .parties { margin: 6px 0 10px; }
  .party { margin: 6px 0 6px 40px; }
  .party .nm { font-weight: bold; }
  .party div { margin: 0; }
  .ref { margin: 2px 0 6px; }
  .agreed { text-align: center; font-weight: bold; margin: 14px 0 10px; letter-spacing: 0.03em; }
  h2 { font-size: 11.5px; margin: 12px 0 4px; }
  p { margin: 0 0 6px; text-align: justify; }
  p.line { text-align: left; }
  table.kv { margin: 2px 0 6px 40px; border-collapse: collapse; }
  table.kv td { padding: 1px 6px 1px 0; vertical-align: top; }
  table.kv td.k { width: 120px; }
  .closing { margin-top: 16px; }
  table.sign { width: 100%; margin-top: 26px; border-collapse: collapse; }
  table.sign td { width: 50%; vertical-align: top; padding: 2px 0; }
  .footer { position: fixed; bottom: 0.5cm; left: 0; right: 0; font-size: 8px; color: #888; text-align: right; }
</style></head><body>
  <div class="logo"><img src="${genesisLogo}" alt="Genesis"></div>
  <h1>${esc(m.title)}</h1>
  <div class="ref">Date: &nbsp;${esc(m.date)}</div>
  <div class="parties">
    <div>This Agreement is made by and between</div>
    <div class="party"><div class="nm">${esc(m.lessor.name)}</div>${m.lessor.lines.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
    <div>&nbsp;Hereinafter referred to as "The <b>Lessor</b>" &ndash;</div>
    <div style="margin:6px 0">&nbsp;And</div>
    <div class="party"><div class="nm">${esc(m.lessee.name)}</div>${m.lessee.lines.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
    <div>&nbsp;Hereinafter referred to as "<b>The Lessee</b>"</div>
  </div>
  <div class="agreed">IT IS THEREFORE AGREED:</div>
  ${m.sections.map((s, i) => `<h2>${i + 1}. ${esc(s.title)}</h2>${s.blocks.map(block).join("")}`).join("")}
  <p class="closing">${esc(m.closing)}</p>
  <table class="sign"><tr>
    <td><b>${esc(m.signature.lessorName)}</b><br><br>${esc(m.signature.signatory)}<br>${esc(m.signature.title)}<br>${esc(m.signature.date)}</td>
    <td><b>Lessee Name</b><br><br>Name<br>Job Title<br>Date</td>
  </tr></table>
  <div class="footer">${esc(m.ref)}</div>
</body></html>`;
}

export const isLeaseAgreementQuote = (q) => isLease(q);
