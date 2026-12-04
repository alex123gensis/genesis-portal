import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fmt } from "../lib/quoteLogic.js";
import { buildMonthlyReport, buildMonthlyDetail, monthRange, monthLabel, sumBuckets, todayIso } from "../lib/monthlyReport.js";
import { saveWorkbook } from "../../lib/saveAs.js";

// Month-wise revenue / cost / margin from real tank movements. Export and
// repo land in the month the tank went Depot Out; a lease's daily rate is
// spread over every month from pick up to return (or to today). The rules
// are in monthlyReport.js - this only lays the buckets out.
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

export default function MonthlyMargin({ quotes, podRebates, movements, movementsError }) {
  const [showAll, setShowAll] = useState(false);
  const [openMonth, setOpenMonth] = useState(null);
  const today = todayIso();
  const report = useMemo(() => buildMonthlyReport(quotes, podRebates, movements, today), [quotes, podRebates, movements, today]);
  const allMonths = useMemo(() => monthRange(report.buckets, today), [report, today]);
  const months = showAll ? allMonths : allMonths.slice(0, 12);
  const rows = months.map((m) => report.buckets[m] || { ...emptyRow(m) });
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

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
        <span style={{ fontSize: 12, color: "#666" }}>
          Export and repo count in the month a tank goes Depot Out; a lease's daily rate is spread from pick up to return (or to today), slab-wise, both days inclusive.
          {" "}{report.tanksCounted} tank movement{report.tanksCounted === 1 ? "" : "s"} across {report.quotesCounted} confirmed quote{report.quotesCounted === 1 ? "" : "s"}.
        </span>
        <span style={{ display: "flex", gap: 6 }}>
          {allMonths.length > 12 && (
            <button onClick={() => setShowAll((s) => !s)}
              style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#fff", color: "#231E1E", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
              {showAll ? "Last 12 months" : `All ${allMonths.length} months`}
            </button>
          )}
          <button onClick={() => downloadExcel()} disabled={!report.tanksCounted}
            style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#231E1E", color: "#fff", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: report.tanksCounted ? "pointer" : "default", opacity: report.tanksCounted ? 1 : 0.5 }}>
            ⬇ Excel (summary + per-tank detail)
          </button>
        </span>
      </div>
      {movementsError && (
        <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 6, padding: 8, fontSize: 12, color: "#8a6216", marginBottom: 8 }}>
          Couldn't read tank movements from Inventory — the month-wise figures below may be incomplete. Refresh to retry.
        </div>
      )}
      {!report.tanksCounted && !movementsError && (
        <div style={{ fontSize: 12, color: "#999", marginBottom: 8 }}>No tank has gone Depot Out on a linked, confirmed job yet — nothing to report by month.</div>
      )}
      <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8 }}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 980 }}>
          <thead>
            <tr>
              <th style={{ ...TH, textAlign: "left" }}>Month</th>
              {COLUMNS.map((c) => <th key={c.key} style={TH}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => {
              const isCurrent = b.month === currentMonth;
              const isOpen = b.month === openMonth;
              return (
                <tr key={b.month} onClick={() => setOpenMonth(isOpen ? null : b.month)} title="Tap for the per-tank detail"
                  style={{ background: isOpen ? "#EDE7F6" : isCurrent ? "#FFF7EA" : "transparent", cursor: "pointer" }}>
                  <td style={{ ...TD, textAlign: "left", fontWeight: 700 }}>
                    <span style={{ color: "#6B46C1", marginRight: 6 }}>{isOpen ? "▾" : "▸"}</span>
                    {monthLabel(b.month)}{isCurrent && <span style={{ marginLeft: 6, fontSize: 10, color: "#F09128", fontWeight: 700 }}>TO DATE</span>}
                  </td>
                  {COLUMNS.map((c) => {
                    const v = b[c.key] || 0;
                    const color = c.tone ? (v < 0 ? "#C53030" : v > 0 ? "#2E7D5B" : "#999") : "#231E1E";
                    return <td key={c.key} style={{ ...TD, color, fontWeight: c.bold ? 700 : 400 }}>{c.fmt(v)}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: "#F7F5F0" }}>
              <td style={{ ...TD, textAlign: "left", fontWeight: 800, borderBottom: "none" }}>Total{!showAll && allMonths.length > 12 ? " (all months)" : ""}</td>
              {COLUMNS.map((c) => {
                const v = total[c.key] || 0;
                const color = c.tone ? (v < 0 ? "#C53030" : v > 0 ? "#2E7D5B" : "#999") : "#231E1E";
                return <td key={c.key} style={{ ...TD, color, fontWeight: 800, borderBottom: "none" }}>{c.fmt(v)}</td>;
              })}
            </tr>
          </tfoot>
        </table>
      </div>

      {openMonth && (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#231E1E" }}>
              {monthLabel(openMonth)} — per-tank profitability · {openRows.length} row{openRows.length === 1 ? "" : "s"}
            </span>
            <button onClick={() => downloadExcel(openMonth)} disabled={!openRows.length}
              style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#fff", color: "#231E1E", padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: openRows.length ? "pointer" : "default" }}>
              ⬇ Excel ({monthLabel(openMonth)})
            </button>
          </div>
          {!openRows.length ? (
            <div style={{ fontSize: 12, color: "#999" }}>No tank movement touches this month.</div>
          ) : (
            <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8 }}>
              <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 1400 }}>
                <thead>
                  <tr>{DETAIL_COLUMNS.filter((c) => c.key !== "month").map((c) => <th key={c.key} style={{ ...TH, textAlign: c.num ? "right" : "left" }}>{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  {openRows.map((r, i) => (
                    <tr key={i}>
                      {DETAIL_COLUMNS.filter((c) => c.key !== "month").map((c) => {
                        const v = r[c.key];
                        const text = c.money ? (v === null || v === undefined ? "—" : `$${fmt(v)}`) : c.num ? count(v) : (v || "—");
                        const color = c.tone && typeof v === "number" ? (v < 0 ? "#C53030" : v > 0 ? "#2E7D5B" : "#999") : "#231E1E";
                        return <td key={c.key} style={{ ...TD, textAlign: c.num ? "right" : "left", color, fontFamily: c.key === "tankNumber" || c.key === "jobNumber" ? "monospace" : "inherit", whiteSpace: c.key === "note" ? "normal" : "nowrap" }}>{text}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function emptyRow(month) {
  return { month };
}
