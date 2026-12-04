import { quoteFileName,
  isLease, isManaged, totalSell, customerSellUsd, totalCost, maxLoad95, num, fmt,
  leaseRateDaily, leaseHasSlabs, leaseSlabs, onHireCharge, offHireCharge, leasePerDayRevenue, leasePerTankRevenue,
  sellCurrency, fromUsd, toUsd, normCurrency,
} from "./quoteLogic.js";
import { slabLabel } from "./leaseSlabs.js";
import { defaultValidityIso } from "./quotesApi.js";

// The customer-facing "Confirmation of Quotation" — the five-page document
// that used to be filled in by hand. Page 1 is built from the quote, page 2
// is the remarks, pages 3-5 are the Carrier's standard terms with the
// quote's own demurrage rates and free days written into clauses 6-8.
//
// Figures print in the quote's sell currency - USD, or AED at its FX rate (22 Sep; was USD-only). A lease gets the same shape
// with the rate block swapped for lease revenue and the sea-freight clauses
// left out; see LEASE notes below.

// ---- Terms and the Included / Excluded checklist ----
//
// Which charges are in the rate follows from the commercial terms of the
// quote, so the checklist defaults come from a terms x item matrix (Alex's
// sheet, 21 Sep) rather than being ticked by hand each time. A quote can
// still override any single line; overrides are stored in `inclusions` as
// {key: true|false} and a key that is not stored takes the terms default.
// Changing Terms clears the overrides, since they were made against the old
// column. Adding an item here needs no migration.
export const TERMS_OPTIONS = [
  { key: "DOOR TO PIER", label: "Door to Pier" },
  { key: "PIER TO PIER", label: "Pier to Pier" },
  { key: "PIER TO DOOR", label: "Pier to Door" },
  { key: "DOOR TO DOOR", label: "Door to Door" },
  { key: "RENTAL LUMPSUM", label: "Rental Lumpsum" },
  { key: "FCA", label: "FCA" },
  { key: "SEA FREIGHT ONLY", label: "Sea Freight Only" },
];
const TERM_KEYS = TERMS_OPTIONS.map((t) => t.key);
export const DEFAULT_TERMS = "PIER TO PIER";

// Columns follow TERMS_OPTIONS order: D-P, P-P, P-D, D-D, Rental, FCA, SFO.
const Y = true, N = false;
export const EXPORT_INCLUSIONS = [
  { key: "origin_carrier_charges",  label: "Origin Carrier Charges",          by: [Y, N, N, Y, N, Y, N] },
  { key: "origin_port_storage",     label: "Origin Port Storage",             by: [N, N, N, N, N, N, N] },
  { key: "origin_port_charges",     label: "Origin Port Charges",             by: [Y, N, N, Y, N, Y, N] },
  { key: "origin_transport",        label: "Origin Transport",                by: [Y, N, N, Y, N, Y, N] },
  { key: "clean_tanks_origin",      label: "Clean Tanks at Origin",           by: [Y, Y, Y, Y, Y, Y, Y] },
  { key: "origin_customs",          label: "Origin Customs",                  by: [Y, N, N, Y, N, N, N] },
  { key: "bill_of_lading",          label: "Bill of Lading",                  by: [Y, N, N, Y, N, Y, N] },
  { key: "sea_freight",             label: "Sea Freight",                     by: [Y, Y, Y, Y, N, Y, Y] },
  { key: "tank_rental",             label: "Tank Rental",                     by: [Y, Y, Y, Y, Y, Y, N] },
  { key: "dest_carrier_charges",    label: "Destination Carrier Charges",     by: [N, N, Y, Y, N, N, N] },
  { key: "dest_port_storage",       label: "Destination Port Storage",        by: [N, N, N, N, N, N, N] },
  { key: "dest_port_charges",       label: "Destination Port Charges",        by: [N, N, Y, Y, N, N, N] },
  { key: "dest_transport",          label: "Destination Transport",           by: [N, N, Y, Y, N, N, N] },
  { key: "dest_customs",            label: "Destination Customs",             by: [N, N, Y, Y, N, N, N] },
  { key: "tank_cleaning_dest",      label: "Tank Cleaning at Destination",    by: [Y, Y, Y, Y, Y, Y, N] },
  { key: "tank_heating",            label: "Tank Heating",                    by: [N, N, N, N, N, N, N] },
  { key: "heel_disposal",           label: "Heel Disposal",                   by: [N, N, N, N, N, N, N] },
  { key: "duties_vat_origin",       label: "Customs Duties / VAT - Origin",   by: [N, N, N, N, N, N, N] },
  { key: "duties_vat_dest",         label: "Customs Duties / VAT - Destination", by: [N, N, N, N, N, N, N] },
];

// Lease list is separate: a lessee's questions are about the depot and the
// tank, not a voyage. All default to Excluded (the lessee's account).
export const LEASE_INCLUSIONS = [
  { key: "depot_lift_out", label: "Depot Lift Out", def: false },
  { key: "depot_lift_in", label: "Depot Lift In", def: false },
  { key: "cleaning_on_return", label: "Cleaning on Return", def: false },
  { key: "on_hire_survey", label: "On-Hire Survey", def: false },
  { key: "off_hire_survey", label: "Off-Hire Survey", def: false },
  { key: "local_trucking", label: "Local Trucking", def: false },
  { key: "insurance", label: "Insurance", def: false },
  { key: "damage_repairs", label: "Repairs from Damage", def: false },
  { key: "periodic_test", label: "Periodic Test / Certification during Lease", def: false },
];

export function termsOf(q) {
  const t = String((q && q.terms) || "").trim().toUpperCase();
  return TERM_KEYS.includes(t) ? t : DEFAULT_TERMS;
}
export function termsLabel(q) {
  const t = termsOf(q);
  return (TERMS_OPTIONS.find((x) => x.key === t) || {}).label || t;
}
export function inclusionsFor(q) {
  return isLease(q) ? LEASE_INCLUSIONS : EXPORT_INCLUSIONS;
}
// The default for one line under this quote's terms, before any override.
export function defaultIncluded(q, key) {
  const item = inclusionsFor(q).find((i) => i.key === key);
  if (!item) return false;
  if (isLease(q)) return !!item.def;
  return !!item.by[TERM_KEYS.indexOf(termsOf(q))];
}
export function isIncluded(q, key) {
  const stored = q && q.inclusions && typeof q.inclusions === "object" ? q.inclusions[key] : undefined;
  if (typeof stored === "boolean") return stored;
  return defaultIncluded(q, key);
}
export function isOverridden(q, key) {
  const stored = q && q.inclusions && typeof q.inclusions === "object" ? q.inclusions[key] : undefined;
  return typeof stored === "boolean" && stored !== defaultIncluded(q, key);
}

// ---- helpers ----
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const dmy = (iso) => {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso);
};
// Every figure the app calculates is USD; the document prints in the
// document currency: the quote's sell currency unless the operator picked
// another one for this print (q.docCurrency - AED / USD / EUR / INR, never
// saved on the quote). Conversion uses the rates stored on the quote.
// money() takes a USD figure. Demurrage / detention rates are
// always USD (Alex, 27 Nov) and print as USD whatever the document currency.
export const docCurrency = (q) => normCurrency(q && q.docCurrency ? q.docCurrency : sellCurrency(q));
const moneyIn = (q) => { const c = docCurrency(q); return (nUsd) => `${c} ${fmt(fromUsd(q, nUsd, c))}`; };
const row = (label, value) => `<tr><td class="k">${esc(label)}</td><td class="v">: ${esc(value)}</td></tr>`;
const bullet = (label, value) => `<tr><td class="k">&bull; ${esc(label)}</td><td class="v">: ${esc(value)}</td></tr>`;

// ---- Page 1 model ----
// One description of page 1, rendered two ways: HTML for the on-screen
// preview / PDF, and .docx for the operator to edit. Rows carry {label,
// value, bullet} or {heading}; both renderers walk the same list.
export function page1Model(q, podRebates) {
  const lease = isLease(q);
  const usd = moneyIn(q);
  const payload = num(q.tankCapacity) && num(q.sg) ? `${Math.round(maxLoad95(q)).toLocaleString()} kg` : "";
  const r = (label, value) => ({ label, value: value ?? "" });
  const b = (label, value) => ({ label, value: value ?? "", bullet: true });
  const rows = [];

  if (lease) {
    rows.push({ heading: "LEASE RATE PER TANK CONTAINER" });
    if (leaseHasSlabs(q)) {
      // One row per slab: "Lease Rate, days 1-90 (per tank per day)" ...
      const slabs = leaseSlabs(q);
      slabs.forEach((s) => rows.push(r(`Lease Rate, ${slabLabel(slabs, s).toLowerCase()} (per tank per day)`, usd(s.rate))));
    } else {
      rows.push(r("Lease Rate (per tank per day)", usd(leaseRateDaily(q))));
    }
    rows.push(r("On-Hire Charge (per tank, one-off)", usd(onHireCharge(q))));
    rows.push(r("Off-Hire Charge (per tank, one-off)", usd(offHireCharge(q))));
    (q.leaseItems || []).filter((it) => (it.label || "").trim()).forEach((it) =>
      rows.push(r(`${it.label} (${(it.basis || "TANK") === "DAY" ? "per tank per day" : "per tank, one-off"})`, usd(toUsd(q, it.amount, it.currency || "USD")))));
    rows.push(r(leaseHasSlabs(q) ? "Total per Day (first slab)" : "Total per Day", usd(leasePerDayRevenue(q))));
    rows.push(r("Total One-off per Tank", usd(leasePerTankRevenue(q))));
  } else {
    rows.push({ heading: "RATE PER TANK CONTAINER" });
    rows.push({ label: "Charge name", value: "Cost", sub: true });
    // Base sell only - the POD rebate is Genesis's destination revenue, not
    // part of the customer's rate.
    rows.push(r("All in Amount", usd(customerSellUsd(q))));
  }
  rows.push(r("Description of cargo", q.product));
  rows.push(r("MSDS provided prior to quotation", q.msdsUrl ? "YES" : "NO"));
  rows.push(r("Classification", q.imoClass));
  rows.push(r("S.G.", q.sg || "NA"));
  rows.push(r("Maximum Permissible Payload (Cargo Weight)", payload));
  if (lease) {
    rows.push(r("Place of on-hire (depot)", q.emptyDepot || q.pol));
    rows.push(r("Place of off-hire (return depot)", q.pod));
    rows.push(r("Type of tank container", q.tankType));
  } else {
    rows.push(r("Place of receipt", q.pol));
    rows.push(r("Place of delivery", q.pod));
    rows.push(r("Type of tank container", q.tankType));
    rows.push(r("Terms", termsLabel(q)));
    rows.push(b("Direct or transshipment", q.routing || "Direct"));
    rows.push(b("Sailing frequency & Transit time", q.transitTime ? `${q.transitTime} days` : ""));
  }
  inclusionsFor(q).forEach((i) => rows.push(b(i.label, isIncluded(q, i.key) ? "Included" : "Excluded")));
  rows.push(b("Valid until", dmy(q.validity || defaultValidityIso(q.quoteDate || new Date()))));

  return {
    lease,
    brand: "GENESIS",
    company: `Genesis Chemical Tank Containers LLC \u00b7 ${lease ? "Tank Container Lease Quotation" : isManaged(q) ? "Freight Quotation \u2014 Shipper-Owned Tank Containers" : "Tank Container Quotation"}`,
    header: [
      ["Date", dmy(q.quoteDate)], ["Quote No.", q.quoteNumber || ""],
      ["To", q.customer || ""], ["Attn", q.attn || ""],
      ["From", q.fromName || ""], ["Ref No", q.refNo || ""],
    ],
    title: `Confirmation of Quotation${lease ? " \u2014 Tank Container Lease" : isManaged(q) ? " \u2014 Shipper-Owned Tank Containers (freight and operations)" : ""}`,
    intro: "Subject to the Genesis Chemical Tanks (the Carrier) terms and conditions, tank availability and approval of MSDS, (the Carrier cannot accept any booking until MSDS has been received and approved) we would like to confirm quotation as follows:",
    rows,
    remarks: q.remarks || "",
    footer: q.quoteNumber || "",
  };
}

// ---- Page 1 HTML ----
function page1(q, podRebates) {
  const m = page1Model(q, podRebates);
  const body = m.rows.map((x) => {
    if (x.heading) return `<tr><th colspan="2">${esc(x.heading)}</th></tr>`;
    if (x.sub) return `<tr><td class="k sub">${esc(x.label)}</td><td class="v sub">${esc(x.value)}</td></tr>`;
    return (x.bullet ? bullet : row)(x.label, x.value);
  }).join("");
  const h = m.header;
  return `
  <div class="page">
    <table class="hdr">
      <tr><td class="k">${esc(h[0][0])}</td><td class="v">: ${esc(h[0][1])}</td><td class="k">${esc(h[1][0])}</td><td class="v">: ${esc(h[1][1])}</td></tr>
      <tr><td class="k">${esc(h[2][0])}</td><td class="v">: ${esc(h[2][1])}</td><td class="k">${esc(h[3][0])}</td><td class="v">: ${esc(h[3][1])}</td></tr>
      <tr><td class="k">${esc(h[4][0])}</td><td class="v">: ${esc(h[4][1])}</td><td class="k">${esc(h[5][0])}</td><td class="v">: ${esc(h[5][1])}</td></tr>
    </table>
    <h1>${esc(m.title)}</h1>
    <p class="intro">${esc(m.intro)}</p>
    <table class="body">${body}</table>
    ${remarksBlock(q)}
  </div>`;
}

// ---- Remarks ----
// Follows the quotation table on the same page and only when there are
// remarks to show - an empty "Remarks" page was just a blank sheet.
function remarksBlock(q) {
  const text = String(q.remarks || "").trim();
  if (!text) return "";
  return `
    <h2 style="margin-top:14px">Remarks</h2>
    <div class="remarks">${esc(text).replace(/\n/g, "<br>")}</div>`;
}

// ---- Pages 3-5: the Carrier's terms ----
// Transcribed from the existing document. Only clauses 6, 7 and 8 carry
// quote data (demurrage rates and free days). For a LEASE, clauses that
// only make sense for an ocean movement (change in freight, loading,
// discharging, truck demurrage, bill of lading conditions) are left out and
// clause 6 states the lease charges instead; the rest is unchanged.
// Every clause as [title, body] where body is a small HTML subset: <b>,
// <br>, <ul><li>, and &amp;. The .docx renderer parses exactly that subset.
export function clauseList(q) {
  const usd = moneyIn(q);
  const lease = isLease(q);
  const C = [];
  C.push(["CARGO SUITABILITY",
    `The Merchant shall comply with rules which are mandatory according to the National Law or by reason of International Convention, relating to the carriage of cargo of a dangerous nature, and shall prior to shipment inform the Carrier in writing of the exact nature of the danger. If the Merchant fails to provide such information and the Carrier becomes subsequently aware of the true dangerous nature of the cargo and the cargo is deemed to be a hazard to life or property, the Carrier may at any place arrange for the cargo to be unloaded, destroyed, or rendered harmless, as circumstances may require without compensation. The Merchant shall indemnify the Carrier against all loss, damage, liability, or expense resulting from such action. The burden of proving that the Carrier knew the exact nature of the danger constituted by the carriage of the said cargo shall rest on the Merchant. Unless otherwise agreed in writing, the carrier shall supply tank containers made of BS 316 grade (or equivalent) stainless steel on the assumption that the cargo is compatible with stainless steel. The Merchant shall indemnify the Carrier for the cost of repairing any damage (including pitting) to the container caused by the cargo not being compatible with stainless steel.`]);
  if (!lease) C.push(["CHANGES IN FREIGHT",
    `This offer is based on current exchange rates! All changes in sea freight, terminal &amp; port costs, inland costs, depot costs, VAT, exchange rates and any other costs over which the Carrier has no control shall be for the account of the Merchant. Port to Port quotations excludes terminal charges and port costs, unless otherwise stated. The Carrier reserves the right to adjust the price offered.`]);
  C.push(["MERCHANT RESPONSIBILITY",
    `THE MERCHANT / SHIPPER / CONSIGNEE IS RESPONSIBLE FOR THE FOLLOWING UNLESS OTHERWISE STATED / AGREED IN WRITING:
    <ul><li>Cargo insurance</li>
    <li>Supplying all labour, equipment (such as hoses &amp; pumps and cleaning of same), for loading and discharging.</li>
    <li>Supplying and fitting of Cargo labels and or Hazard labels</li>
    <li>Supplying and fitting of customs seals</li>
    <li>Wharfage charges, port storage charges and demurrage for any road, rail, and port area equipment, whilst a container is under load.</li>
    <li>Cost of heating of product prior to loading or discharge</li>
    <li>Customs transit documents, taxes (including VAT) and all duties.</li>
    <li>Additional trucking costs and / or pier demurrage resulting from missing Port Time slot due no fault of the Carrier</li>
    <li>Additional cleaning costs exceeding depot tariff for this product.</li>
    <li>Additional costs for heel disposal (anything over 20 liters) including handling, drumming, waste disposal etc. The Carrier will charge the Merchant container demurrage until the heel is removed and the container is available in a serviceable condition.</li></ul>`]);
  C.push(["SHIPMENT OF DANGEROUS GOODS",
    `<b>Labeling, Hazardous Goods Declarations and Documentation</b><br>The labeling of tank containers in accordance with IMDG and/or any other applicable national and/or international laws (e.g., US DOT, ADR, UK DOT) as well as correct Hazardous Goods Declarations and documentations is the responsibility of the Merchant. Any penalties and associated costs incurred due to non-compliance will be for Merchant's account.<br><br>
    <b>International labeling requirements (for hazardous goods only)</b><br>The Merchant must ensure that the tank containers loaded with hazardous cargoes are labeled as per the requirements of Section 5.3 of the IMDG code Volume 1. The labels required are as follows: EITHER: 4 x hazardous placard labels showing the hazardous class and U.N. Number, OR: 4 x hazardous placard labels showing the hazardous class and 4 x labels showing the U.N. Number adjacent to the hazardous placard labels. These labels must be placed one on each side and one on each end of the unit. In addition to the above, the Proper Shipping Name of the product should be durably marked on at least both sides of the tank. All the labels are to be provided by the Merchant.`]);
  C.push(["PAYMENT TERMS", `All charges are payable immediately upon receipt of invoice from the Carrier.`]);
  if (lease) {
    const rateWording = leaseHasSlabs(q)
      ? (() => {
          const slabs = leaseSlabs(q);
          const items = slabs.map((s) => `<li>${slabLabel(slabs, s)}: <b>${usd(s.rate)}</b> per tank container per day</li>`).join("");
          return `The lease rate per tank container per day is slab-wise, counted for each tank container from the date it leaves the Carrier's depot (Depot Out):<ul>${items}</ul>The rate applies until the date the tank container is returned empty to the Carrier's nominated depot (Empty In), both days inclusive.`;
        })()
      : `The lease rate of <b>${usd(leaseRateDaily(q))}</b> per tank container per day applies from the date the container leaves the Carrier's depot (Depot Out) until the date it is returned empty to the Carrier's nominated depot (Empty In), both days inclusive.`;
    C.push(["LEASE CHARGES",
      `${rateWording} An on-hire charge of <b>${usd(onHireCharge(q))}</b> and an off-hire charge of <b>${usd(offHireCharge(q))}</b> per tank container apply once each. Charges are invoiced calendar monthly in arrears and payable upon receipt.`]);
  } else {
    C.push(["TANK CONTAINER DEMURRAGE",
      `To be assessed at Load Demurrage <b>USD ${fmt(num(q.demurrageRatePOL))}</b> and Discharge Demurrage <b>USD ${fmt(num(q.demurrageRatePOD))}</b> per container per day for any days in excess of the free time, as follows`]);
    const fl = num(q.freeTimePOL), fd = num(q.freeTimePOD);
    C.push(["LOADING",
      `The Carrier will make the empty container available for loading a maximum of <b>${fl}</b> days prior to the vessel's published sailing date. (If the Merchant requires the containers earlier, each additional day, will be charged at the above demurrage rates). The Merchant has <b>${fl}</b> days from the date the empty container is collected from the depot, to load and deliver laden containers to the pier. If the container is not at the pier by the <b>${fl}th</b> day from the container pick up date, the Carrier will charge container demurrage to the Merchant from <b>${fl + 1}th</b> day until the laden container is delivered to Pier. If the container is delivered late to the pier, resulting in the intended vessel sailing being missed, the Carrier will charge container demurrage to the Merchant until the container is shipped on board the next available Vessel (Vessel Sailing Date). In the event of long-term demurrage, the Carrier will charge container demurrage to the Merchant, calendar monthly in arrears and invoice must be paid upon receipt`]);
    C.push(["DISCHARGING",
      `<b>${fd}</b> days free from the vessel arrival date, (including day of arrival), to customs clear, discharge of cargo and return the empty container to the Carriers nominated depot or terminal (Notice must be given in writing, prior to return). Container demurrage will remain in place, even when containers are delayed because of inspection by Official Authority or due to public holidays. The Carrier cannot be held responsible for any consequential costs resulting from any delay. Unless otherwise instructed by the Merchant, the Carrier will invoice demurrage to the Consignee, but in the event of non-payment, the Merchant will be fully liable. In the event of long-term demurrage, the Carrier will charge container demurrage to the Merchant, calendar monthly in arrears and invoice must be paid upon receipt`]);
    C.push(["TRUCK DEMURRAGE FOR LOADING AND DISCHARGE",
      `All truck demurrage is for the Merchants account. The Carrier to invoice the Merchant at local tariff rates (free time and hourly rate). Details available upon request.`]);
  }
  C.push(["MERCHANT HAULAGE",
    `If the Merchant choose to arrange their own local trucking, the Merchant agree to take responsibility for any damage that occurs to the container while under the control of the Merchant or its agent or local sub-contractor. Any damage to the container, not reported in writing to the Carrier, prior to collection by the Merchant or their representative, will be deemed to be damage which has occurred to the container whilst in the custody of the Merchant. The cost of repair to the container will be for the account of the Merchant. The container will remain on demurrage to the Merchant, until the repairs have been completed and the container is in serviceable condition, ready for another load.`]);
  C.push(["REPAIR OF CONTAINER / REPLACEMENT VALUE OF CONTAINER",
    `The Merchant shall be liable for all damage to the container whilst in the procession of the Merchant, its agents, the Consignor or the Consignee or whilst the Merchants cargo is carried in said container. If the container is declared a total loss, then the Merchant shall be liable for the replacement cost of the container`]);
  C.push(["SECURITY DEPOSIT",
    `The Carrier may require the Merchant (or Shipper / Consignee) to make a security deposit to the Carrier or its local representative, to cover any container demurrage and / or any other demurrage due. Also, to cover the cost of repair of any damage to the container which may occur whilst the container is under the control of the Merchant (or Shipper / Consignee) and its appointed sub-contractor. The Carrier may agree to waiver its right requiring the Shipper or Consignee to make a security deposit, however in return, the Merchant must give a written undertaking to pay for any demurrage (container or other) and to pay for any damage to container whilst under Shipper / Consignee control. In any case, in the event of nonpayment, by Shipper / Consignee, the Merchant is liable for costs (demurrage and repairs)`]);
  C.push(["EVENTS BEYOND THE CARRIERS CONTROL",
    `The Carrier reserves the right to charge the Merchant for container demurrage and other consequential costs resulting from delays caused by strikes, civil unrest, terrorism, acts of Gods or any events outside of the Carriers control`]);
  if (!lease) C.push(["CARRIERS - BILL OF LADING CONDITIONS",
    `All transports are subject to the Carriers terms and in accordance with the Carriers bill of lading conditions, which are printed on the Carriers bill of lading to be submitted at actual transports. A copy of the conditions can be provided upon request`]);
  C.push(["ACCEPTANCE OF QUOTATION",
    `A booking from the Merchant will be interpreted as an acceptance of the Carriers ${lease ? "lease rate, charges" : "freight rate, demurrage"} and the Carriers terms and conditions`]);

  return C;
}

function terms(q) {
  const C = clauseList(q);
  const clauses = C.map(([title, body], i) => `<div class="clause"><h3>${i + 1}. ${title}</h3><div>${body}</div></div>`).join("");
  return `
  <div class="page terms">
    ${clauses}
    <div class="sign">
      <div>Signed for and on behalf of The Carrier</div>
      <table><tr><td>-----------------<br>Signature &amp; stamp</td><td>-----------------<br>Date</td></tr></table>
    </div>
  </div>`;
}

export function buildQuotationHTML(q, podRebates = {}) {
  const lease = isLease(q);
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${esc(quoteFileName(q, "Quotation"))}</title>
<style>
  @page { size: A4; margin: 1.5cm 1.5cm 2cm 1.5cm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #000; margin: 0; }
  .page { page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  .brand { display:flex; justify-content:space-between; align-items:baseline; border-bottom: 2px solid #F09128; padding-bottom: 6px; margin-bottom: 10px; }
  .brand .name { font-size: 16px; font-weight: bold; color: #F09128; letter-spacing: 0.04em; }
  .brand .co { font-size: 9px; color: #444; }
  table.hdr { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  table.hdr td { padding: 2px 4px; vertical-align: top; }
  table.hdr td.k { width: 8%; font-weight: bold; white-space: nowrap; }
  table.hdr td.v { width: 42%; }
  h1 { font-size: 13px; margin: 10px 0 6px; }
  h2 { font-size: 13px; margin: 0 0 8px; }
  h3 { font-size: 10.5px; margin: 8px 0 3px; }
  p.intro { margin: 0 0 8px; }
  table.body { width: 100%; border-collapse: collapse; }
  table.body th { text-align: left; background: #f0f0f0; padding: 4px; font-size: 10.5px; border: 1px solid #ccc; }
  table.body td { padding: 2px 4px; vertical-align: top; }
  table.body td.k { width: 52%; }
  table.body td.sub { font-weight: bold; }
  .remarks { border: 1px solid #ddd; padding: 8px; white-space: pre-line; }
  .terms .clause { margin-bottom: 4px; }
  .terms ul { margin: 2px 0 2px 16px; padding: 0; }
  .terms li { margin: 0; }
  .sign { margin-top: 24px; }
  .sign table { margin-top: 20px; width: 60%; }
  .sign td { padding-right: 30px; }
  .footer { position: fixed; bottom: 0.4cm; left: 0; right: 0; font-size: 8px; color: #888; text-align: right; }
  @media print { .footer { display:block; } }
</style></head><body>
  <div class="brand">
    <span class="name">GENESIS</span>
    <span class="co">${esc(page1Model(q, podRebates).company)}</span>
  </div>
  ${page1(q, podRebates)}
  ${terms(q)}
  <div class="footer">${esc(q.quoteNumber || "")}</div>
</body></html>`;
}
