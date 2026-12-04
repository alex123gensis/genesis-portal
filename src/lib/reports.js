import * as XLSX from "xlsx";
import { saveWorkbook } from "./saveAs.js";
import {
  TANK_STATUS, daysUntil, idlingDays, depotInDate, isThirdParty, tpHireCost, originDemurrageDays, dischargeDemurrageDays,
  originDemurrageCost, dischargeDemurrageCost, totalDemurrageCost, localLeaseDays, localLeaseRevenue, localLeaseRateSummary, hasLeaseRate, hasLeaseSlabs, fmt,
} from "./tankLogic.js";

// ---- Shared HTML builder (for the PDF/print path) ----
export function buildReportHTML(title, columns, rows) {
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const today = new Date().toISOString().slice(0, 10);
  const headerRow = columns.map((c) => `<th style="border:1px solid #000;padding:4px 6px;text-align:left;white-space:nowrap;">${esc(c.label)}</th>`).join("");
  const bodyRows = rows.map((r) => `<tr>${columns.map((c) => `<td style="border:1px solid #000;padding:3px 6px;${c.align === "right" ? "text-align:right;" : ""}">${esc(r[c.key])}</td>`).join("")}</tr>`).join("");
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${esc(title)} — ${today}</title>
<style>
  @page { size: A3 landscape; margin: 1cm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color:#000; }
  table { border-collapse: collapse; width: 100%; }
  .title { text-align:center; font-size:18px; font-weight:bold; margin-bottom: 4px; }
  .sub { text-align:center; color:#555; margin-bottom: 14px; }
</style></head>
<body>
  <div class="title">GENESIS CHEMICAL TANK CONTAINERS LLC</div>
  <div class="sub">${esc(title)} — ${today} — ${rows.length} tank${rows.length === 1 ? "" : "s"}</div>
  <table><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table>
</body></html>`;
}

// ---- Shared Excel builder ----
export function downloadReportExcel(title, columns, rows) {
  const today = new Date().toISOString().slice(0, 10);
  const aoa = [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => r[c.key] ?? ""))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = columns.map(() => ({ wch: 16 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, title.replace(/[\\/?*\[\]:]/g, "-").slice(0, 31));
  saveWorkbook(wb, `${title.replace(/[^a-zA-Z0-9]+/g, "-")}-${today}.xlsx`);
}

// ---- Geography: country -> locations, from the depots table + the fleet ----
// A tank's country is looked up from its depot location in the depots table
// (the master), falling back to the tank's own country column, else "Unknown".
const up = (s) => String(s || "").trim().toUpperCase();
export function buildGeography(tanks, depots) {
  const countryOfLocation = {};
  (depots || []).forEach((d) => { if (d.location) countryOfLocation[up(d.location)] = up(d.country) || "UNKNOWN"; });
  const countryOf = (t) => countryOfLocation[up(t.depot)] || up(t.country) || "UNKNOWN";
  const locations = {};   // country -> Set(location)
  (depots || []).forEach((d) => { const c = up(d.country) || "UNKNOWN"; (locations[c] ||= new Set()).add(up(d.location)); });
  tanks.forEach((t) => { if (t.depot) (locations[countryOf(t)] ||= new Set()).add(up(t.depot)); });
  const countries = Object.keys(locations).sort();
  return {
    countries,
    locationsIn: (country) => [...(locations[country] || [])].sort(),
    countryOf,
    filterTanks: (country, location) => tanks.filter((t) => (!country || countryOf(t) === country) && (!location || up(t.depot) === location)),
  };
}

// ---- Report definitions ----
// Each report is { key, title, description, columns, getRows(tanks) }.
// Job Number is included in every report where it's meaningful.

const COL = {
  tankNumber: { key: "tankNumber", label: "Tank Number" },
  jobNumber: { key: "jobNumber", label: "Job Number" },
  status: { key: "status", label: "Status" },
  depot: { key: "depot", label: "Depot" },
  country: { key: "country", label: "Country" },
  customer: { key: "customer", label: "Customer" },
  owner: { key: "owner", label: "Tank Owner" },
};

// Tank Owner = the lessor / owning company on the tank (CS Leasing, Legacy
// Tanks, Exsif ...). Third-party and customer-owned tanks are flagged so the
// class is visible in the same column (Alex, 26 Oct: owner info missing from
// Tank Master and Reports).
export const ownerLabel = (t) => {
  const o = (t.tankOwner || "").trim();
  if (isThirdParty(t)) return `${o || "third party"} (hired)`;
  if (t.ownership === "CUSTOMER_OWNED") return `${o || "customer"} (customer-owned)`;
  return o || "\u2014";
};

export const REPORTS = [
  {
    key: "idling",
    title: "Idling Tanks",
    description: "Depot Tanks and Empty Available tanks, sorted by longest idle first.",
    columns: [COL.tankNumber, COL.owner, COL.jobNumber, COL.status, COL.depot, { key: "idlingSince", label: "Idling Since" }, { key: "idlingDays", label: "Idling Days", align: "right" }],
    getRows: (tanks) => tanks
      .filter((t) => t.status === "MT UC" || t.status === "MT AVAILABLE")
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), jobNumber: t.manualJobNumber || "—", status: TANK_STATUS[t.status]?.label || t.status,
        depot: t.depot || "—", idlingSince: depotInDate(t) || "—", idlingDays: idlingDays(t) ?? "—",
        _sort: idlingDays(t) ?? -1,
      }))
      .sort((a, b) => b._sort - a._sort),
  },
  {
    key: "inventory",
    title: "Full Inventory",
    description: "Every tank in the fleet with full current data.",
    columns: [
      COL.tankNumber, COL.owner, { key: "pol", label: "POL" }, { key: "pod", label: "POD" }, COL.status, COL.country, COL.depot,
      { key: "cbm", label: "CBM", align: "right" }, COL.customer, COL.jobNumber, { key: "carrier", label: "Carrier" },
    ],
    getRows: (tanks, geo) => [...tanks]
      .sort((a, b) => (a.tankNumber || "").localeCompare(b.tankNumber || ""))
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), pol: t.pol || "—", pod: t.pod || "—", status: TANK_STATUS[t.status]?.label || t.status,
        country: geo ? geo.countryOf(t) : (t.country || "—"),
        depot: t.depot || "—", cbm: t.capacity || "—", customer: t.customer || "—", jobNumber: t.manualJobNumber || "—", carrier: t.carrier || "—",
      })),
  },
  {
    key: "byOwner",
    title: "Fleet by Tank Owner",
    description: "Every tank grouped by its owner (lessor), then status - who owns what and where it is.",
    columns: [
      COL.owner, COL.tankNumber, COL.status, COL.country, COL.depot, COL.jobNumber, COL.customer,
      { key: "pol", label: "POL" }, { key: "pod", label: "POD" }, { key: "leaseEnd", label: "Master Lease End" }, { key: "nextTest", label: "Next Test" },
    ],
    getRows: (tanks, geo) => tanks
      .map((t) => ({
        owner: ownerLabel(t), tankNumber: t.tankNumber, status: TANK_STATUS[t.status]?.label || t.status,
        country: geo ? geo.countryOf(t) : (t.country || "—"), depot: t.depot || "—", jobNumber: t.manualJobNumber || "—",
        customer: t.customer || "—", pol: t.pol || "—", pod: t.pod || "—", leaseEnd: t.leaseEndDate || "—", nextTest: t.nextTestDate || "—",
      }))
      .sort((a, b) => a.owner.localeCompare(b.owner) || a.status.localeCompare(b.status) || a.tankNumber.localeCompare(b.tankNumber)),
  },
  {
    key: "byLocation",
    title: "Inventory by Country and Location",
    description: "Every tank grouped by country, then depot location - where the fleet is right now.",
    columns: [
      COL.country, { key: "location", label: "Location" }, { key: "operator", label: "Depot Operator" }, COL.tankNumber, COL.owner, COL.status,
      COL.jobNumber, COL.customer, { key: "since", label: "At Depot Since" },
    ],
    getRows: (tanks, geo) => tanks
      .map((t) => ({
        country: geo ? geo.countryOf(t) : (t.country || "—"), location: (t.depot || "—").toUpperCase(), operator: t.depotOperator || "—",
        tankNumber: t.tankNumber, owner: ownerLabel(t), status: TANK_STATUS[t.status]?.label || t.status, jobNumber: t.manualJobNumber || "—",
        customer: t.customer || "—", since: depotInDate(t) || t.lastStatusChangeDate || "—",
      }))
      .sort((a, b) => a.country.localeCompare(b.country) || a.location.localeCompare(b.location) || a.status.localeCompare(b.status) || a.tankNumber.localeCompare(b.tankNumber)),
  },
  {
    key: "onLease",
    title: "On Lease",
    description: "Every tank currently On Lease, with accrued revenue.",
    columns: [
      COL.tankNumber, COL.customer, COL.depot, { key: "leaseStart", label: "Lease Start" }, { key: "leaseEnd", label: "Lease End" },
      { key: "days", label: "Days", align: "right" }, { key: "rate", label: "Rate/Day ($)", align: "right" }, { key: "revenue", label: "Revenue ($)", align: "right" },
      { key: "owner", label: "Owner" }, { key: "hire", label: "Hire cost ($)", align: "right" }, { key: "net", label: "Net ($)", align: "right" },
    ],
    getRows: (tanks) => tanks
      .filter((t) => t.status === "ON LEASE")
      .map((t) => ({
        tankNumber: t.tankNumber, customer: t.customer || "—", depot: t.depot || "—",
        leaseStart: t.leaseStartDate || t.leaseDepotOutDate || "—", leaseEnd: t.leaseEndDate || t.leaseDepotInDate || "—", days: localLeaseDays(t),
        rate: hasLeaseSlabs(t) ? localLeaseRateSummary(t) : (t.localLeaseRateDaily || "—"),
        revenue: hasLeaseRate(t) ? fmt(localLeaseRevenue(t)) : "rate not set",
        owner: ownerLabel(t),
        hire: isThirdParty(t) ? fmt(tpHireCost(t)) : "—",
        net: hasLeaseRate(t) ? fmt((localLeaseRevenue(t) || 0) - (isThirdParty(t) ? tpHireCost(t) : 0)) : "—",
      })),
  },
  {
    key: "demurrage",
    title: "Demurrage",
    description: "Every tank currently accruing demurrage, origin or discharge.",
    columns: [
      COL.tankNumber, COL.owner, COL.jobNumber, COL.status, { key: "originDays", label: "Origin Days", align: "right" },
      { key: "originCost", label: "Origin Cost ($)", align: "right" }, { key: "dischargeDays", label: "Discharge Days", align: "right" },
      { key: "dischargeCost", label: "Discharge Cost ($)", align: "right" }, { key: "totalCost", label: "Total Cost ($)", align: "right" },
    ],
    getRows: (tanks) => tanks
      .filter((t) => originDemurrageDays(t) > 0 || dischargeDemurrageDays(t) > 0)
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), jobNumber: t.manualJobNumber || "—", status: TANK_STATUS[t.status]?.label || t.status,
        originDays: originDemurrageDays(t), originCost: t.demurrageRateOrigin ? fmt(originDemurrageCost(t)) : "rate not set",
        dischargeDays: dischargeDemurrageDays(t), dischargeCost: t.demurrageRateDestination ? fmt(dischargeDemurrageCost(t)) : "rate not set",
        totalCost: (t.demurrageRateOrigin || t.demurrageRateDestination) ? fmt(totalDemurrageCost(t)) : "—",
        _sort: totalDemurrageCost(t),
      }))
      .sort((a, b) => b._sort - a._sort),
  },
  {
    key: "allocated",
    title: "Allocated",
    description: "Every tank currently allocated to an export job, awaiting Depot Out.",
    columns: [
      COL.tankNumber, COL.owner, COL.jobNumber, COL.customer, { key: "pol", label: "POL" }, { key: "pod", label: "POD" }, COL.depot,
      { key: "freeTimeOrigin", label: "Free Time Origin" }, { key: "rateOrigin", label: "Rate Origin ($/day)" },
      { key: "freeTimeDest", label: "Free Time Dest." }, { key: "rateDest", label: "Rate Dest. ($/day)" },
    ],
    getRows: (tanks) => tanks
      .filter((t) => t.status === "MT ALLOCATED")
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), jobNumber: t.manualJobNumber || "—", customer: t.customer || "—",
        pol: t.pol || "—", pod: t.pod || "—", depot: t.depot || "—",
        freeTimeOrigin: t.freeTimeOrigin || "—", rateOrigin: t.demurrageRateOrigin || "—",
        freeTimeDest: t.freeTimeDestination || "—", rateDest: t.demurrageRateDestination || "—",
      })),
  },
  {
    key: "certExpiry",
    title: "Tank Test Expiry",
    description: "Every tank with a test date on file, sorted soonest/most overdue first.",
    columns: [COL.tankNumber, COL.owner, COL.jobNumber, COL.status, { key: "lastTest", label: "Last Test" }, { key: "nextTest", label: "Next Test" }, { key: "daysUntil", label: "Days Until Due", align: "right" }],
    getRows: (tanks) => tanks
      .filter((t) => t.nextTestDate)
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), jobNumber: t.manualJobNumber || "—", status: TANK_STATUS[t.status]?.label || t.status,
        lastTest: t.lastTestDate || "—", nextTest: t.nextTestDate, daysUntil: daysUntil(t.nextTestDate),
        _sort: daysUntil(t.nextTestDate),
      }))
      .sort((a, b) => a._sort - b._sort),
  },
  {
    key: "leaseExpiry",
    title: "Master Lease Expiry",
    description: "Every tank with a lease end date on file, sorted soonest/most overdue first.",
    columns: [COL.tankNumber, COL.owner, COL.customer, COL.status, { key: "leaseEnd", label: "Lease End" }, { key: "daysUntil", label: "Days Until Due", align: "right" }],
    getRows: (tanks) => tanks
      .filter((t) => t.leaseEndDate)
      .map((t) => ({
        tankNumber: t.tankNumber, owner: ownerLabel(t), customer: t.customer || "—", status: TANK_STATUS[t.status]?.label || t.status,
        leaseEnd: t.leaseEndDate, daysUntil: daysUntil(t.leaseEndDate),
        _sort: daysUntil(t.leaseEndDate),
      }))
      .sort((a, b) => a._sort - b._sort),
  },
];
