import * as XLSX from "xlsx";
import { quoteFileName, COST_SECTIONS, COST_SECTION_ORDER, sectionTotal, totalCost, totalPlyDays, podRebateFor, totalSell, marginOf, rentalPerDay, fxRateFor, fmt, num, quoteTypeOf, quoteTypeLabel, isExport, isLease, isRepo, leaseRateDaily, leaseHasSlabs, leaseSlabs, onHireCharge, offHireCharge, leasePerDayRevenue, leasePerTankRevenue, leasePerTankMargin, sellCurrency, fxRate, toUsd } from "./quoteLogic.js";
import { slabLabel } from "./leaseSlabs.js";
import { defaultValidityIso } from "./quotesApi.js";
import { saveWorkbook } from "../../lib/saveAs.js";

// Builds and downloads a formatted costing sheet for one quote — Details,
// Costing (all three sections with line items and totals), and Rental/
// Margin summary, all on one sheet.
export function downloadQuoteExcel(quote, podRebates) {
  const rows = [];
  rows.push(["GENESIS CHEMICAL TANK CONTAINERS LLC"]);
  rows.push([`Quotation — ${quote.quoteNumber || "(not yet saved)"}`]);
  rows.push([]);

  rows.push(["QUOTE DETAILS"]);
  rows.push(["Costing Type", quoteTypeLabel(quote)]);
  rows.push(["Status", quote.status]);
  rows.push(["Quote Date", quote.quoteDate]);
  rows.push(["Validity", quote.validity || `${defaultValidityIso(quote.quoteDate || new Date())} (default)`]);
  if (!isRepo(quote)) {
    rows.push([isLease(quote) ? "Customer (Lessee)" : "Customer", quote.customer]);
    rows.push(["Shipper", quote.shipper]);
  }
  rows.push(["POL", quote.pol]);
  rows.push(["POD", quote.pod]);
  rows.push(["Product", quote.product]);
  rows.push(["UN No.", quote.unNo]);
  rows.push(["IMO Class", quote.imoClass]);
  rows.push(["SG", quote.sg]);
  rows.push(["Tank Capacity (L)", quote.tankCapacity]);
  rows.push(["Sell Currency", sellCurrency(quote)]);
  rows.push(["FX rates (per 1 USD)", ["AED", "OMR", "EUR", "INR", "CNY"].map((c) => `${c} ${fxRateFor(quote, c)}`).join(" · ")]);
  rows.push([]);

  // Each line is shown as entered (with its currency) and in USD at the
  // quote's rate; subtotals and totals are USD.
  rows.push(["COSTING"]);
  rows.push(["Section", "Line Item", "Vendor", "Amount", "Currency", "Amount (USD)", "Valid Until", "Remarks"]);
  COST_SECTION_ORDER.forEach((section) => {
    (quote.costs[section] || []).forEach((it) => {
      rows.push([COST_SECTIONS[section].title, it.label, it.vendor, num(it.amount), it.currency || "USD", toUsd(quote, it.amount, it.currency || "USD"), it.validUntil || `${defaultValidityIso(quote.quoteDate || new Date())} (default)`, it.remarks || ""]);
    });
    rows.push(["", "", `${COST_SECTIONS[section].title} Subtotal (USD)`, "", "", sectionTotal(quote, section)]);
  });
  rows.push(["", "", "TOTAL COST (USD)", "", "", totalCost(quote)]);
  rows.push([]);

  // The money block is whatever this type of sheet actually has. A lease
  // sells two daily rates against a one-off cost and has no lump-sum margin;
  // a repo has cost and nothing else.
  if (isRepo(quote)) {
    rows.push(["COST SUMMARY"]);
    rows.push(["Internal repositioning - no revenue", ""]);
    rows.push(["Total Repo Cost ($)", totalCost(quote)]);
  } else if (isLease(quote)) {
    rows.push(["LEASE REVENUE"]);
    rows.push(["Item", "Basis", "Entered in", "Amount (USD)"]);
    if (leaseHasSlabs(quote)) {
      const slabs = leaseSlabs(quote);
      slabs.forEach((s) => rows.push([`Lease Rate, ${slabLabel(slabs, s).toLowerCase()}`, "per day", "", s.rate]));
    } else {
      rows.push(["Lease Rate", "per day", "", leaseRateDaily(quote)]);
    }
    rows.push(["On-Hire Charge", "per tank", "", onHireCharge(quote)]);
    rows.push(["Off-Hire Charge", "per tank", "", offHireCharge(quote)]);
    (quote.leaseItems || []).forEach((it) => {
      rows.push([it.label, (it.basis || "TANK") === "DAY" ? "per day" : "per tank", it.currency || "USD", toUsd(quote, it.amount, it.currency || "USD")]);
    });
    rows.push([]);
    rows.push(["SUMMARY"]);
    rows.push([leaseHasSlabs(quote) ? "Revenue per Day, first slab ($)" : "Revenue per Day ($)", leasePerDayRevenue(quote)]);
    rows.push(["One-off Revenue per Tank ($)", leasePerTankRevenue(quote)]);
    rows.push(["Depot Costs per Tank ($)", totalCost(quote)]);
    rows.push(["One-off Margin per Tank ($)", leasePerTankMargin(quote)]);
    rows.push(["Note", "Per-day and per-tank figures are on different bases and are not added. No lease duration is quoted."]);
  } else {
    rows.push(["RENTAL / MARGIN"]);
    rows.push(["Free Time POL (days)", quote.freeTimePOL]);
    rows.push(["Demurrage Rate POL (USD/day)", quote.demurrageRatePOL]);
    rows.push(["Free Time POD (days)", quote.freeTimePOD]);
    rows.push(["Demurrage Rate POD (USD/day)", quote.demurrageRatePOD]);
    rows.push(["Transit Time (days)", quote.transitTime]);
    rows.push(["Total PLY Days", totalPlyDays(quote)]);
    rows.push([`Base Sell (${sellCurrency(quote)}, as entered)`, num(quote.baseSell)]);
    rows.push(["Base Sell (USD)", toUsd(quote, quote.baseSell, sellCurrency(quote))]);
    rows.push(["POD Rebate ($)", podRebateFor(quote, podRebates)]);
    rows.push(["Total Revenue - Base Sell + POD Rebate ($)", totalSell(quote, podRebates)]);
    rows.push(["Total Cost ($)", totalCost(quote)]);
    rows.push(["Margin ($)", marginOf(quote, podRebates)]);
    rows.push(["Rental Per Day ($)", rentalPerDay(quote, podRebates)]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 26 }, { wch: 30 }, { wch: 22 }, { wch: 14 }, { wch: 10 }, { wch: 14 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Costing Sheet");

  const filename = `${quoteFileName(quote, "Costing")}.xlsx`;
  saveWorkbook(wb, filename);
}
