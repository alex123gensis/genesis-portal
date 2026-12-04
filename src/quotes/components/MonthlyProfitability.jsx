import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fmt } from "../lib/quoteLogic.js";
import { buildMonthlyReport, buildMonthlyDetail, monthRange, monthLabel, sumBuckets, todayIso, emptyBucket } from "../lib/monthlyReport.js";
import { saveWorkbook } from "../../lib/saveAs.js";

// The "Month-wise Profitability" tab. Month chips across the top (newest
// first), one month open at a time: KPI cards, the per-tank table with a
// total row, Excel for that month or for every month. An all-months summary
// table can be toggled in. Export and repo land in the month the tank went
// Depot Out; a lease's daily rate is spread over every month from pick up
// to return (or to today). Rules live in monthlyReport.js.
const TH = { textAlign: "right", padding: "8px 8px", fontSize: 11, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.03em", whiteSpace: "nowrap", borderBottom: "1px solid #e0ddd3" };
const TD = { textAlign: "right", padding: "8px 8px", fontSize: 13, whiteSpace: "nowrap", borderBottom: "1px solid #f0ede6", fontVariantNumeric: "tabular-nums" };
const money = (n) => (n ? `$${fmt(n)}` : "—");
const count = (n) => (n ? n.toLocaleString() : "—");

const COLUMNS = [
  { key: "exportTanks", label: "Export tanks out", fmt: count, group: "Export" },
  { key: "exportRevenue", label: "Export revenue", fmt: money, group: "Export" },
  { key: "exportMargin", label: "Export margin", fmt: money, group: "Export", tone: true },
  { key: "leaseTankDays", label: "Lease tank-days", fmt: count, group: "Lease" },
  { key: "leaseDailyRevenue", label: "Lease daily revenue", fmt: money, group: "Lease" },
  { key: "leaseOneOffRevenue", label: "Lease one-off", fmt: money, group: "Lease" },
  { key: "leaseCost", label: "Lease depot cost", fmt: money, group: "Lease" },
  { key: "leaseHireCost", label: "Hired-tank cost", fmt: money, group: "Lease" },
  { key: "managedTanks", label: "Managed tanks out", fmt: count, group: "Managed" },
  { key: "managedRevenue", label: "Managed revenue", fmt: money, group: "Managed" },
  { key: "managedMargin", label: "Managed margin", fmt: money, group: "Managed", tone: true },
  { key: "repoCost", label: "Repo cost", fmt: money, group: "Repo" },
  { key: "revenue", label: "Revenue", fmt: money, group: "Total" },
  { key: "cost", label: "Cost", fmt: money, group: "Total" },
  { key: "margin", label: "Margin", fmt: money, group: "Total", tone: true, bold: true },
];

// Per-tank profitability columns (Alex, 22 Sep): job, tank, POL, POD, type
// of business, total sell, total buy, depot out, customer, net margin,
// margin per day - plus the month, return date, days and quote for context.
const DETAIL_COLUMNS = [
  { key: "month", label: "Month", fmt: (v) => monthLabel(v) },
  { key: "jobNumber", label: "Job Number" },
  { key: "tankNumber", label: "Tank Number" },
  { key: "customer", label: "Customer" },
  { key: "type", label: "Type of Business" },
  { key: "pol", label: "POL" },
  { key: "pod", label: "POD" },
  { key: "depotOut", label: "Depot Out" },
  { key: "emptyIn", label: "Empty In" },
  { key: "days", label: "Days", num: true },
  { key: "sell", label: "Total Sell ($)", num: true, money: true },
  { key: "buy", label: "Total Buy ($)", num: true, money: true },
  { key: "margin", label: "Net Margin ($)", num: true, money: true, tone: true },
  { key: "marginPerDay", label: "Margin / Day ($)", num: true, money: true, tone: true },
  { key: "quoteNumber", label: "Quote" },
  { key: "note", label: "Basis" },
];
const detailAoa = (rows) => [
  DETAIL_COLUMNS.map((c) => c.label),
  ...rows.map((r) => DETAIL_COLUMNS.map((c) => {
    const v = r[c.key];
    if (c.key === "month") return monthLabel(v);
    if (c.num) return v === null || v === undefined || v === "" ? "" : Math.round(Number(v) * 100) / 100;
    return v ?? "";
  })),
];
const DETAIL_WIDTHS = DETAIL_COLUMNS.map((c) => ({ wch: c.key === "note" ? 40 : c.key === "customer" ? 26 : c.key === "quoteNumber" || c.key === "jobNumber" ? 22 : 14 }));

export default function MonthlyProfitability({ quotes, podRebates, movements, movementsError }) {
  const [showAll, setShowAll] = useState(false);
  const [openMonth, setOpenMonth] = useState(() => todayIso().slice(0, 7));
  const today = todayIso();
  const report = useMemo(() => buildMonthlyReport(quotes, podRebates, movements, today), [quotes, podRebates, movements, today]);
  const allMonths = useMemo(() => monthRange(report.buckets, today), [report, today]);
  const total = sumBuckets(Object.values(report.buckets));
  const currentMonth = today.slice(0, 7);

  const detailFor = (m) => buildMonthlyDetail(quotes, podRebates, movements, m, today);
  const openRows = useMemo(() => (openMonth ? detailFor(openMonth) : []), [openMonth, quotes, podRebates, movements, today]); // eslint-disable-line react-hooks/exhaustive-deps

  // One workbook: Summary (month rows) + Detail (every tank-month row, all
  // months) + one sheet per month with the same detail, so a month can be
  // handed over on its own. Rows come from the same functions as the screen.
  const downloadExcel = (onlyMonth = null) => {
    const wb = XLSX.utils.book_new();
    const monthsOut = onlyMonth ? [onlyMonth] : allMonths.slice().reverse();
    if (!onlyMonth) {
      const header = ["Month", ...COLUMNS.map((c) => c.label)];
    const body = allMonths.map((m) => {
      const b = report.buckets[m] || emptyRow(m);
      return [monthLabel(m), ...COLUMNS.map((c) => Math.round((b[c.key] || 0) * 100) / 100)];
    });
      body.push(["TOTAL", ...COLUMNS.map((c) => Math.round((total[c.key] || 0) * 100) / 100)]);
      const ws = XLSX.utils.aoa_to_sheet([
        ["Genesis Quotes - month-wise margin (Confirmed quotes, from Inventory tank movements)"],
        [`As of ${today}. Export/repo: month of Depot Out. Lease: daily rate spread from pick up to return (or today), both days inclusive, slab-wise; on-hire in pick-up month, off-hire in return month.`],
        [],
        header, ...body,
      ]);
      ws["!cols"] = [{ wch: 12 }, ...COLUMNS.map(() => ({ wch: 18 }))];
      XLSX.utils.book_append_sheet(wb, ws, "Summary");
      const all = monthsOut.flatMap((m) => detailFor(m));
      const wsAll = XLSX.utils.aoa_to_sheet(detailAoa(all));
      wsAll["!cols"] = DETAIL_WIDTHS;
      XLSX.utils.book_append_sheet(wb, wsAll, "Detail - all months");
    }
    for (const m of monthsOut) {
      const rows = detailFor(m);
      if (!rows.length) continue;
      const t = rows.reduce((a, r) => ({ sell: a.sell + r.sell, buy: a.buy + r.buy, margin: a.margin + r.margin }), { sell: 0, buy: 0, margin: 0 });
      const aoa = detailAoa(rows);
      aoa.push([]);
      aoa.push(["TOTAL", "", "", "", "", "", "", "", "", "", Math.round(t.sell * 100) / 100, Math.round(t.buy * 100) / 100, Math.round(t.margin * 100) / 100, "", "", `${rows.length} tank row${rows.length === 1 ? "" : "s"}`]);
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = DETAIL_WIDTHS;
      XLSX.utils.book_append_sheet(wb, ws, monthLabel(m).replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
    }
    saveWorkbook(wb, onlyMonth ? `Genesis profitability ${monthLabel(onlyMonth)}.xlsx` : `Genesis monthly profitability ${today}.xlsx`);
  };

  const selRows = openRows;
  const sel = openMonth ? (report.buckets[openMonth] || emptyBucketFor(openMonth)) : null;
  const kpi = (label, value, color = "#231E1E", sub) => (
    <div key={label} style={{ flex: "1 1 150px", minWidth: 150, background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8, padding: "12px 14px", position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 4, background: color }} />
      <div style={{ fontSize: 22, fontWeight: 800, color: "#231E1E", lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 12, color: "#666", marginTop: 5, fontWeight: 600 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>{sub}</div>}
    </div>
  );
  const tone = (v) => (v < 0 ? "#C53030" : v > 0 ? "#2E7D5B" : "#8a8578");

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <span style={{ fontSize: 13, color: "#666" }}>Pick a month. Confirmed quotes only, from real tank movements in Inventory.</span>
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button onClick={() => setShowAll((s) => !s)}
            style={{ border: "1px solid #231E1E", borderRadius: 4, background: showAll ? "#231E1E" : "#fff", color: showAll ? "#fff" : "#231E1E", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
            {showAll ? "Hide all-months summary" : "All-months summary"}
          </button>
          <button onClick={() => downloadExcel()} disabled={!report.tanksCounted}
            style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#231E1E", color: "#fff", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: report.tanksCounted ? "pointer" : "default", opacity: report.tanksCounted ? 1 : 0.5 }}>
            ⬇ Excel — all months
          </button>
        </span>
      </div>
      {movementsError && (
        <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 6, padding: 8, fontSize: 12, color: "#8a6216", marginBottom: 8 }}>
          Couldn't read tank movements from Inventory (migration 043 needed there) — figures may be incomplete. Refresh to retry.
        </div>
      )}
      {!report.tanksCounted && !movementsError && (
        <div style={{ fontSize: 12, color: "#999", marginBottom: 8 }}>No tank has gone Depot Out on a linked, confirmed job yet — nothing to report by month.</div>
      )}

      {/* Month chips, newest first */}
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 6, marginBottom: 12 }}>
        {allMonths.map((m) => {
          const b = report.buckets[m];
          const active = m === openMonth;
          const isCurrent = m === currentMonth;
          return (
            <button key={m} onClick={() => setOpenMonth(m)}
              style={{ flex: "none", minWidth: 118, textAlign: "left", padding: "8px 10px", borderRadius: 6, cursor: "pointer",
                border: `1px solid ${active ? "#F09128" : "#e0ddd3"}`, background: active ? "#F09128" : "#fff", color: active ? "#fff" : "#231E1E" }}>
              <div style={{ fontSize: 12, fontWeight: 800 }}>{monthLabel(m)}{isCurrent ? " ·" : ""}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: active ? "#fff" : tone(b?.margin || 0) }}>{b ? `$${Math.round(b.margin).toLocaleString()}` : "—"}</div>
              <div style={{ fontSize: 10, color: active ? "rgba(255,255,255,0.85)" : "#999" }}>{b ? `${b.exportTanks} exp · ${b.leaseTankDays} lease-days` : "no movement"}</div>
            </button>
          );
        })}
      </div>

      {showAll && (
        <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8, marginBottom: 14 }}>
          <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 980 }}>
            <thead>
              <tr>
                <th style={{ ...TH, textAlign: "left" }}>Month</th>
                {COLUMNS.map((c) => <th key={c.key} style={TH}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {allMonths.map((m) => {
                const b = report.buckets[m] || emptyBucketFor(m);
                return (
                  <tr key={m} onClick={() => setOpenMonth(m)} style={{ background: m === openMonth ? "#FFF7EA" : "transparent", cursor: "pointer" }}>
                    <td style={{ ...TD, textAlign: "left", fontWeight: 700 }}>{monthLabel(m)}{m === currentMonth ? <span style={{ marginLeft: 6, fontSize: 10, color: "#F09128" }}>TO DATE</span> : null}</td>
                    {COLUMNS.map((c) => {
                      const v = b[c.key] || 0;
                      return <td key={c.key} style={{ ...TD, color: c.tone ? tone(v) : "#231E1E", fontWeight: c.bold ? 700 : 400 }}>{c.fmt(v)}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ background: "#F7F5F0" }}>
                <td style={{ ...TD, textAlign: "left", fontWeight: 800, borderBottom: "none" }}>Total</td>
                {COLUMNS.map((c) => {
                  const v = total[c.key] || 0;
                  return <td key={c.key} style={{ ...TD, color: c.tone ? tone(v) : "#231E1E", fontWeight: 800, borderBottom: "none" }}>{c.fmt(v)}</td>;
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {sel && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 800, color: "#231E1E" }}>
              {monthLabel(openMonth)}{openMonth === currentMonth && <span style={{ marginLeft: 8, fontSize: 11, color: "#F09128", fontWeight: 700 }}>TO DATE</span>}
            </span>
            <button onClick={() => downloadExcel(openMonth)} disabled={!selRows.length}
              style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#fff", color: "#231E1E", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: selRows.length ? "pointer" : "default", opacity: selRows.length ? 1 : 0.5 }}>
              ⬇ Excel — {monthLabel(openMonth)}
            </button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            {kpi("Revenue", `$${Math.round(sel.revenue).toLocaleString()}`, "#2B6CB0", `Export $${Math.round(sel.exportRevenue).toLocaleString()} · Lease $${Math.round(sel.leaseDailyRevenue + sel.leaseOneOffRevenue).toLocaleString()}${sel.managedRevenue ? ` · Managed $${Math.round(sel.managedRevenue).toLocaleString()}` : ""}`)}
            {kpi("Cost", `$${Math.round(sel.cost).toLocaleString()}`, "#8a8578", `Export $${Math.round(sel.exportCost).toLocaleString()} · Lease depot $${Math.round(sel.leaseCost).toLocaleString()}${sel.leaseHireCost ? ` · Hired tanks $${Math.round(sel.leaseHireCost).toLocaleString()}` : ""}${sel.repoCost ? ` · Repo $${Math.round(sel.repoCost).toLocaleString()}` : ""}`)}
            {kpi("Net margin", `$${Math.round(sel.margin).toLocaleString()}`, tone(sel.margin), sel.revenue ? `${Math.round((sel.margin / sel.revenue) * 100)}% of revenue` : undefined)}
            {kpi("Export tanks out", sel.exportTanks.toLocaleString(), "#231E1E", `margin $${Math.round(sel.exportMargin).toLocaleString()}`)}
            {kpi("Lease tank-days", sel.leaseTankDays.toLocaleString(), "#6B46C1", `${sel.leaseTanksOut} out · ${sel.leaseTanksIn} returned this month`)}
          </div>
          {!selRows.length ? (
            <div style={{ fontSize: 12, color: "#999" }}>No tank movement touches this month.</div>
          ) : (
            <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8 }}>
              <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 1400 }}>
                <thead>
                  <tr>{DETAIL_COLUMNS.filter((c) => c.key !== "month").map((c) => <th key={c.key} style={{ ...TH, textAlign: c.num ? "right" : "left" }}>{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  {selRows.map((r, i) => (
                    <tr key={i}>
                      {DETAIL_COLUMNS.filter((c) => c.key !== "month").map((c) => {
                        const v = r[c.key];
                        const text = c.money ? (v === null || v === undefined ? "—" : `$${fmt(v)}`) : c.num ? count(v) : (v || "—");
                        const color = c.tone && typeof v === "number" ? tone(v) : "#231E1E";
                        return <td key={c.key} style={{ ...TD, textAlign: c.num ? "right" : "left", color, fontFamily: c.key === "tankNumber" || c.key === "jobNumber" ? "monospace" : "inherit", whiteSpace: c.key === "note" ? "normal" : "nowrap" }}>{text}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: "#F7F5F0" }}>
                    {DETAIL_COLUMNS.filter((c) => c.key !== "month").map((c) => {
                      const v = c.key === "sell" || c.key === "buy" || c.key === "margin" || c.key === "days" ? selRows.reduce((a, r) => a + (r[c.key] || 0), 0) : null;
                      const text = v === null ? (c.key === "jobNumber" ? "TOTAL" : "") : c.money ? `$${fmt(v)}` : v.toLocaleString();
                      return <td key={c.key} style={{ ...TD, textAlign: c.num ? "right" : "left", fontWeight: 800, borderBottom: "none", color: c.key === "margin" ? tone(v) : "#231E1E" }}>{text}</td>;
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function emptyRow(month) {
  return { month };
}
const emptyBucketFor = (month) => ({ ...emptyBucket(month) });
