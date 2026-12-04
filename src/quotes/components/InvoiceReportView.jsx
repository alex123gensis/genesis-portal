import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "../supabaseClient.js";
import { fetchTanksForJob } from "../lib/quotesApi.js";
import { fmt, quoteJobNumbers, isRepo } from "../lib/quoteLogic.js";
import { fetchAllInvoices, componentsFor, rollupDetail, componentLabel, JOB_STATUS, matchHeads } from "../lib/invoiceApi.js";
import { displayStatus } from "./QuoteList.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Invoice report (Alex, 6 Nov 2026): every job on a confirmed quote with its
// invoicing status - No invoice / Partially invoiced (some sell components
// billed) / Fully invoiced (every required component billed) / Mismatch (an
// invoice off the quote, either way) / Waived - with invoice party, job, POL,
// POD, tank numbers (Inventory) and the invoices themselves (044 + 047).
const SEL = { padding: "8px 10px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, background: "#fff" };
const today = () => new Date().toISOString().slice(0, 10);
const daysBetween = (a, b) => (a && b ? Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000) : null);
const ORDER = { NONE: 0, MISMATCH: 1, PARTIAL: 2, WAIVED: 3, FULL: 4 };
const FILTERS = [["ALL", "All"], ["NONE", "No invoice"], ["PARTIAL", "Partially invoiced"], ["FULL", "Fully invoiced"], ["MISMATCH", "Mismatch"]];

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export default function InvoiceReportView({ quotes, podRebates, onOpenQuote }) {
  const [invoices, setInvoices] = useState(null);
  const [bls, setBls] = useState({});
  const [tanksByJob, setTanksByJob] = useState({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState({});

  // jobs = every job linked to a confirmed quote (repositioning sells nothing - left out)
  const jobs = useMemo(() => {
    const out = [];
    quotes.filter((q) => displayStatus(q) === "CONFIRMED" && !isRepo(q)).forEach((q) => quoteJobNumbers(q).forEach((j) => out.push({ job: String(j).trim().toUpperCase(), quote: q })));
    return out;
  }, [quotes]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [inv, { data: bl }] = await Promise.all([
          fetchAllInvoices(),
          supabase.from("quote_bl").select("job_number, bl_number, bl_status, issued_by, sailing_date, date_of_issue"),
        ]);
        if (cancelled) return;
        const im = {}; inv.forEach((r) => { const k = String(r.jobNumber).toUpperCase(); (im[k] = im[k] || []).push(r); });
        const bm = {}; (bl || []).forEach((r) => { if (r.job_number) { const k = String(r.job_number).toUpperCase(); if (!bm[k] || r.bl_status === "FINAL") bm[k] = r; } });
        setInvoices(im); setBls(bm);
        const uniq = [...new Set(jobs.map((j) => j.job))];
        const lists = await mapLimit(uniq, 6, async (j) => { try { return [j, await fetchTanksForJob(j)]; } catch { return [j, []]; } });
        if (cancelled) return;
        setTanksByJob(Object.fromEntries(lists));
      } catch (e) { if (!cancelled) setInvoices({}); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [jobs]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    if (!invoices) return [];
    return jobs.map(({ job, quote: q }) => {
      const inv = invoices[job] || [];
      const bl = bls[job] || null;
      const tanks = tanksByJob[job] || [];
      const departed = tanks.filter((t) => t.depot_out_date);
      const count = tanks.length || Math.max(0, ...inv.map((i) => i.tankCount || 0));
      const comps = componentsFor(q, podRebates);
      const d = rollupDetail(q, inv, podRebates);
      const covered = d.covered;
      const status = d.status;
      const real = inv.filter((i) => i.status !== "WAIVED");
      // still to invoice: required per-tank components not yet billed at all + the short balance of partly billed ones
      const openUsd = comps.filter((c) => c.required && !covered.has(c.key) && c.basis === "TANK").reduce((s, c) => s + c.rateUsd * count, 0) + d.shortUsd;
      const openDay = comps.filter((c) => c.required && !covered.has(c.key) && c.basis === "DAY").map((c) => c.label);
      const invoicedUsd = d.invoicedUsd;
      const expectedUsd = d.expectedUsd;
      const sailed = (bl && bl.sailing_date) || (departed.length ? departed.map((t) => t.depot_out_date).sort()[0] : null);
      const sailedFrom = bl && bl.sailing_date ? "BL" : departed.length ? "depot out" : "";
      // a short freight component is named by the quote's cost heads not found on the invoice lines (049)
      const hm = matchHeads(q, inv);
      const shortFreight = d.comps.find((c) => c.component === "FREIGHT" && c.state === "SHORT");
      const openHeads = shortFreight ? (hm.hasLines ? hm.open.map((h) => h.label) : []) : [];
      const missing = comps.filter((c) => c.required && !covered.has(c.key)).map((c) => componentLabel(c.key))
        .concat(d.comps.filter((c) => c.state === "SHORT").map((c) => c.component === "FREIGHT" ? (openHeads.length ? openHeads.join(", ") : hm.heads.length ? "Freight balance (no charge lines on the invoice to name the head)" : "Freight balance") : `${componentLabel(c.component)} balance`));
      return {
        job, quoteNumber: q.quoteNumber || "", quoteId: q.id, quoteType: q.quoteType || "EXPORT", party: q.customer || "", shipper: q.shipper || "", pol: q.pol || "", pod: q.pod || "",
        tanks: tanks.map((t) => t.tank_number), tankCount: count, status, invoices: inv, invoiceCount: real.length,
        invoicedUsd, expectedUsd, varianceUsd: invoicedUsd - expectedUsd, openUsd, openDay, missing,
        blNumber: bl ? bl.bl_number || "" : "", blStatus: bl ? bl.bl_status : "", sailed, sailedFrom, daysSinceSailed: sailed ? daysBetween(sailed, today()) : null,
        lastInvoice: real.length ? real.map((i) => i.invoiceDate).filter(Boolean).sort().slice(-1)[0] || "" : "",
      };
    }).sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.daysSinceSailed || 0) - (a.daysSinceSailed || 0));
  }, [jobs, invoices, bls, tanksByJob, podRebates]);

  const visible = rows.filter((r) => (filter === "ALL" || r.status === filter) &&
    (!search.trim() || [r.job, r.quoteNumber, r.party, r.pol, r.pod, r.blNumber, ...r.tanks, ...r.invoices.map((i) => i.invoiceNo)].join(" ").toUpperCase().includes(search.trim().toUpperCase())));

  const count = (k) => rows.filter((r) => r.status === k).length;
  const kpi = {
    jobs: rows.length, none: count("NONE"), partial: count("PARTIAL"), full: count("FULL"), mismatch: count("MISMATCH"),
    invoicedUsd: rows.reduce((s, r) => s + r.invoicedUsd, 0), openUsd: rows.reduce((s, r) => s + r.openUsd, 0),
    sailedNoInvoice: rows.filter((r) => r.status === "NONE" && r.sailed).length,
  };

  const exportExcel = () => {
    const jobsAoa = [["Status", "Invoice party", "Shipper", "Job number", "Quote", "Type", "POL", "POD", "Tanks", "Tank numbers", "Invoices", "Invoiced USD", "Expected USD (invoiced items)", "Variance USD", "Still to invoice", "Open USD (per-tank items)", "Last invoice date", "BL number", "BL status", "Sailed", "Sailed date from", "Days since sailed"]];
    visible.forEach((r) => jobsAoa.push([JOB_STATUS[r.status].label, r.party, r.shipper, r.job, r.quoteNumber, r.quoteType, r.pol, r.pod, r.tankCount, r.tanks.join(", "), r.invoiceCount, Number(r.invoicedUsd.toFixed(2)), Number(r.expectedUsd.toFixed(2)), Number(r.varianceUsd.toFixed(2)), r.missing.join(", "), Number(r.openUsd.toFixed(2)), r.lastInvoice, r.blNumber, r.blStatus, r.sailed || "", r.sailedFrom, r.daysSinceSailed ?? ""]));
    const invAoa = [["Invoice party", "Job number", "Quote", "POL", "POD", "Bills", "Invoice no", "Invoice date", "Currency", "Amount", "Amount USD", "Tanks", "Days", "Period from", "Period to", "Expected USD", "Variance USD", "Variance %", "Status", "Remarks", "Recorded by", "File"]];
    visible.forEach((r) => r.invoices.forEach((i) => invAoa.push([r.party, r.job, r.quoteNumber, r.pol, r.pod, componentLabel(i.component), i.invoiceNo, i.invoiceDate, i.currency, i.amount === "" ? "" : i.amount, i.amountUsd ?? "", i.tankCount ?? "", i.days === "" ? "" : i.days, i.periodFrom, i.periodTo, i.expectedTotalUsd ?? "", i.varianceUsd ?? "", i.variancePct == null ? "" : Number(Number(i.variancePct).toFixed(2)), i.status, i.remarks, i.uploadedBy, i.fileUrl])));
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet(jobsAoa); ws1["!cols"] = jobsAoa[0].map((h, i) => ({ wch: i === 9 ? 60 : 16 }));
    const ws2 = XLSX.utils.aoa_to_sheet(invAoa); ws2["!cols"] = invAoa[0].map(() => ({ wch: 16 }));
    XLSX.utils.book_append_sheet(wb, ws1, "Jobs"); XLSX.utils.book_append_sheet(wb, ws2, "Invoices");
    saveWorkbook(wb, `Genesis-Invoice-Report-${today()}.xlsx`);
  };

  const Tile = ({ label, value, color, sub, onClick, active }) => (
    <div onClick={onClick} style={{ flex: "1 1 140px", background: active ? "#faf9f5" : "#fff", border: `1px solid ${active ? "#231E1E" : "#e0ddd3"}`, borderRadius: 8, padding: "12px 14px", position: "relative", overflow: "hidden", cursor: onClick ? "pointer" : "default" }}>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 4, background: color }} />
      <div style={{ fontSize: 22, fontWeight: 800 }}>{value}</div><div style={{ fontSize: 12, color: "#666", fontWeight: 600 }}>{label}</div>{sub && <div style={{ fontSize: 11, color: "#999" }}>{sub}</div>}
    </div>
  );
  const TD = { padding: "5px 8px", borderBottom: "1px solid #eee", verticalAlign: "top" };
  const toggle = (k) => setExpanded((e) => ({ ...e, [k]: !e[k] }));

  return (
    <div>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 700 }}>Invoice report - jobs on confirmed quotes</span>
        <button onClick={exportExcel} disabled={loading} style={{ padding: "8px 12px", border: "1px solid #2E7D5B", borderRadius: 4, background: "#fff", color: "#2E7D5B", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>{"📊"} Excel</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <Tile label="Jobs" value={kpi.jobs} color="#231E1E" onClick={() => setFilter("ALL")} active={filter === "ALL"} />
        <Tile label="No invoice" value={kpi.none} color={JOB_STATUS.NONE.bg} sub={`${kpi.sailedNoInvoice} already sailed`} onClick={() => setFilter("NONE")} active={filter === "NONE"} />
        <Tile label="Partially invoiced" value={kpi.partial} color={JOB_STATUS.PARTIAL.bg} onClick={() => setFilter("PARTIAL")} active={filter === "PARTIAL"} />
        <Tile label="Fully invoiced" value={kpi.full} color={JOB_STATUS.FULL.bg} onClick={() => setFilter("FULL")} active={filter === "FULL"} />
        <Tile label="Mismatch" value={kpi.mismatch} color={JOB_STATUS.MISMATCH.bg} onClick={() => setFilter("MISMATCH")} active={filter === "MISMATCH"} />
        <Tile label="Invoiced (USD)" value={`$${fmt(kpi.invoicedUsd)}`} color="#2E7D5B" />
        <Tile label="Still to invoice (USD)" value={`$${fmt(kpi.openUsd)}`} color="#C53030" sub="unbilled freight / POD rebate / on-off-hire + short balances" />
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search job, party, port, tank, invoice, BL…" style={{ ...SEL, flex: "2 1 220px" }} />
        <span style={{ display: "inline-flex", border: "1px solid #231E1E", borderRadius: 4, overflow: "hidden" }}>
          {FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} style={{ padding: "7px 10px", border: "none", background: filter === k ? "#231E1E" : "#fff", color: filter === k ? "#fff" : "#231E1E", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>{l}</button>
          ))}
        </span>
        <span style={{ fontSize: 12, color: "#666" }}>{loading ? "loading tanks from Inventory…" : `${visible.length} job${visible.length === 1 ? "" : "s"}`}</span>
      </div>
      <div style={{ overflowX: "auto", border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff" }}>
        <table style={{ borderCollapse: "collapse", fontSize: 12, minWidth: 1100, width: "100%" }}>
          <thead><tr>{["Status", "Invoice party", "Job", "POL", "POD", "Tanks", "Invoices", "Invoiced USD", "Still to invoice", "Sailed", "BL"].map((h) => <th key={h} style={{ textAlign: "left", padding: "6px 8px", borderBottom: "2px solid #e0ddd3", whiteSpace: "nowrap", background: "#faf9f5" }}>{h}</th>)}</tr></thead>
          <tbody>
            {visible.map((r) => {
              const st = JOB_STATUS[r.status];
              return [
                <tr key={r.job} style={{ cursor: "pointer" }} onClick={() => toggle(r.job)}>
                  <td style={TD}><span style={{ background: st.bg, color: "#fff", padding: "2px 7px", borderRadius: 4, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{st.label}</span></td>
                  <td style={{ ...TD, fontWeight: 700 }}>{r.party}<div style={{ fontSize: 10, color: "#999", fontWeight: 400 }}>{r.quoteNumber} · {r.quoteType}</div></td>
                  <td style={{ ...TD, fontFamily: "monospace" }}>{r.job}</td>
                  <td style={TD}>{r.pol}</td>
                  <td style={TD}>{r.pod}</td>
                  <td style={{ ...TD, maxWidth: 240 }} title={r.tanks.join(", ")}><b>{r.tankCount}</b> <span style={{ color: "#666", fontFamily: "monospace", fontSize: 11 }}>{r.tanks.slice(0, 3).join(", ")}{r.tanks.length > 3 ? ` +${r.tanks.length - 3}` : ""}</span></td>
                  <td style={{ ...TD, whiteSpace: "nowrap" }}>{r.invoiceCount ? <>{r.invoiceCount} <span style={{ color: "#666" }}>({[...new Set(r.invoices.filter((i) => i.status !== "WAIVED").map((i) => componentLabel(i.component).split(" (")[0]))].join(", ")})</span></> : "-"}{r.lastInvoice && <div style={{ fontSize: 10, color: "#999" }}>last {r.lastInvoice}</div>}</td>
                  <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}>{r.invoiceCount ? `$${fmt(r.invoicedUsd)}` : "-"}{r.status === "MISMATCH" && <div style={{ fontSize: 10, color: "#C53030" }}>+${fmt(r.varianceUsd)} above quote</div>}{r.invoiceCount && r.status !== "MISMATCH" && r.expectedUsd ? <div style={{ fontSize: 10, color: "#999" }}>of ${fmt(r.expectedUsd)}</div> : null}</td>
                  <td style={{ ...TD, maxWidth: 220, color: r.missing.length ? "#C53030" : "#2E7D5B" }}>{r.missing.length ? <>{r.missing.map((m) => m.split(" (")[0]).join(", ")}{r.openUsd ? <div style={{ fontSize: 10 }}>${fmt(r.openUsd)}</div> : null}</> : "nothing"}</td>
                  <td style={{ ...TD, whiteSpace: "nowrap", color: r.status === "NONE" && r.daysSinceSailed > 7 ? "#C53030" : "#444" }}>{r.sailed || "-"}{r.daysSinceSailed != null && <div style={{ fontSize: 10 }}>{r.daysSinceSailed} d ago{r.sailedFrom === "depot out" ? " (depot out)" : ""}</div>}</td>
                  <td style={{ ...TD, whiteSpace: "nowrap" }}>{r.blNumber || "-"}{r.blStatus && <div style={{ fontSize: 10, color: "#999" }}>{r.blStatus}</div>}</td>
                </tr>,
                expanded[r.job] && (
                  <tr key={`${r.job}-x`}>
                    <td colSpan={11} style={{ padding: "6px 12px 10px 28px", background: "#faf9f5", borderBottom: "1px solid #eee" }}>
                      {r.invoices.length ? (
                        <table style={{ borderCollapse: "collapse", fontSize: 11 }}>
                          <thead><tr>{["Bills", "Invoice", "Date", "Amount", "Expected USD", "Variance", "Status", "Remarks", "By"].map((h) => <th key={h} style={{ textAlign: "left", padding: "2px 10px 2px 0", color: "#8a8578" }}>{h}</th>)}</tr></thead>
                          <tbody>{r.invoices.map((i) => (
                            <tr key={i.id}>
                              <td style={{ padding: "2px 10px 2px 0" }}>{componentLabel(i.component)}</td>
                              <td style={{ padding: "2px 10px 2px 0", fontWeight: 700 }}>{i.status === "WAIVED" ? "(waived)" : i.invoiceNo || "-"}{i.fileUrl ? <> · <a href={i.fileUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>file</a></> : null}</td>
                              <td style={{ padding: "2px 10px 2px 0" }}>{i.invoiceDate || "-"}{i.periodFrom ? ` (${i.periodFrom} to ${i.periodTo || "?"})` : ""}</td>
                              <td style={{ padding: "2px 10px 2px 0", textAlign: "right" }}>{i.amount === "" ? "-" : `${i.currency} ${fmt(i.amount)}`}</td>
                              <td style={{ padding: "2px 10px 2px 0", textAlign: "right" }}>{i.expectedTotalUsd != null ? `$${fmt(i.expectedTotalUsd)}` : "-"}{i.days ? ` (${i.days} d)` : ""}</td>
                              <td style={{ padding: "2px 10px 2px 0", textAlign: "right", color: i.status === "MISMATCH" ? "#C53030" : "#444" }}>{i.varianceUsd != null ? `${i.varianceUsd >= 0 ? "+" : ""}$${fmt(i.varianceUsd)}` : "-"}</td>
                              <td style={{ padding: "2px 10px 2px 0" }}>{i.status}</td>
                              <td style={{ padding: "2px 10px 2px 0", color: "#666" }}>{i.remarks}</td>
                              <td style={{ padding: "2px 10px 2px 0", color: "#999" }}>{i.uploadedBy}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      ) : <span style={{ color: "#999" }}>No invoice recorded.</span>}
                      {r.openDay.length > 0 && <div style={{ color: "#8a6216", marginTop: 4 }}>{r.openDay.join(", ")} not invoiced yet (per-day item - amount depends on the period).</div>}
                      <div style={{ marginTop: 6 }}><button onClick={(e) => { e.stopPropagation(); onOpenQuote && onOpenQuote(r.quoteId); }} style={{ padding: "4px 10px", border: "1px solid #231E1E", background: "#fff", borderRadius: 4, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>Open quote / record invoice</button></div>
                    </td>
                  </tr>
                ),
              ];
            })}
            {!loading && visible.length === 0 && <tr><td colSpan={11} style={{ padding: 16, color: "#999", textAlign: "center" }}>Nothing to show.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>
        Fully invoiced = every required sell component billed (freight to the customer + POD rebate to the agent at POD; for a lease: rent + on/off-hire where charged). Partially = some billed. Mismatch = billed above the quote; billed below the quote counts as partial with the balance still to invoice. Demurrage and other charges are billed only when they arise and never hold a job back. Click a row for its invoices.
      </div>
    </div>
  );
}
