import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchExportDepartures } from "../lib/quotesApi.js";
import { quoteJobNumbers } from "../lib/quoteLogic.js";
import { saveWorkbook } from "../../lib/saveAs.js";

// Export jobs that were executed (tanks went Depot Out in the period) but
// have no quote linked in this app - money moving with no costing behind
// it. Inventory supplies the departures (migration 044); the link check is
// against every quote here, whatever its status, since a Draft linked to
// the job still counts as "quoted".
const INPUT = { padding: "6px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13 };
const TH = { textAlign: "left", padding: "8px 8px", fontSize: 11, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.03em", whiteSpace: "nowrap", borderBottom: "1px solid #e0ddd3" };
const TD = { textAlign: "left", padding: "8px 8px", fontSize: 13, whiteSpace: "nowrap", borderBottom: "1px solid #f0ede6" };

const firstOfMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
const firstOfPrevMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function UnquotedJobs({ quotes }) {
  const now = new Date();
  const [from, setFrom] = useState(firstOfPrevMonth(now));
  const [to, setTo] = useState(todayIso());
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);

  const linked = useMemo(() => new Set(quotes.flatMap((q) => quoteJobNumbers(q))), [quotes]);

  const run = async () => {
    setBusy(true); setError(null);
    try { setRows(await fetchExportDepartures(from, to)); }
    catch (err) { setRows(null); setError(err.message || String(err)); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (open && rows === null && !busy) run(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Group by job; a tank with no job number is its own problem and is
  // listed under "(no job number)".
  const groups = useMemo(() => {
    if (!rows) return [];
    const map = new Map();
    for (const r of rows) {
      const key = r.jobNumber || "(no job number)";
      if (!map.has(key)) map.set(key, { jobNumber: key, tanks: [], customer: r.customer, pol: r.pol, pod: r.pod, first: r.depotOut, last: r.depotOut, quoted: !!r.jobNumber && linked.has(r.jobNumber) });
      const g = map.get(key);
      g.tanks.push(r);
      if (r.depotOut < g.first) g.first = r.depotOut;
      if (r.depotOut > g.last) g.last = r.depotOut;
      if (!g.customer && r.customer) g.customer = r.customer;
    }
    return [...map.values()].sort((a, b) => a.first.localeCompare(b.first) || a.jobNumber.localeCompare(b.jobNumber));
  }, [rows, linked]);
  const unquoted = groups.filter((g) => !g.quoted);
  const quotedCount = groups.length - unquoted.length;

  const downloadExcel = () => {
    const aoa = [["Job Number", "Tank Number", "Depot Out", "Customer", "POL", "POD", "Tank status"]];
    unquoted.forEach((g) => g.tanks.forEach((t) => aoa.push([g.jobNumber, t.tankNumber, t.depotOut, t.customer, t.pol, t.pod, t.status])));
    const ws = XLSX.utils.aoa_to_sheet([[`Export jobs with Depot Out ${from} to ${to} and no quote linked in Genesis Quotes`], [], ...aoa]);
    ws["!cols"] = [{ wch: 22 }, { wch: 14 }, { wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 16 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Unquoted jobs");
    saveWorkbook(wb, `Genesis unquoted export jobs ${from} to ${to}.xlsx`);
  };

  return (
    <div style={{ background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8, padding: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button onClick={() => setOpen((o) => !o)} style={{ border: "none", background: "none", padding: 0, fontSize: 13, fontWeight: 700, color: "#231E1E", cursor: "pointer" }}>
          {open ? "▾" : "▸"} Export jobs executed without a quote
          {rows && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: unquoted.length ? "#C53030" : "#2E7D5B" }}>{unquoted.length} job{unquoted.length === 1 ? "" : "s"}</span>}
        </button>
        {open && (
          <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
            Depot Out from <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={INPUT} />
            to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={INPUT} />
            <button onClick={run} disabled={busy} style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#231E1E", color: "#fff", padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: busy ? "default" : "pointer" }}>{busy ? "Checking…" : "Check"}</button>
            <button onClick={downloadExcel} disabled={!unquoted.length} style={{ border: "1px solid #231E1E", borderRadius: 4, background: "#fff", color: "#231E1E", padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: unquoted.length ? "pointer" : "default", opacity: unquoted.length ? 1 : 0.5 }}>⬇ Excel</button>
          </span>
        )}
      </div>
      {open && (
        <div style={{ marginTop: 10 }}>
          {error && <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 6, padding: 8, fontSize: 12, color: "#8a6216" }}>Couldn't read departures from Inventory: {error}. Migration 044 must be applied there.</div>}
          {rows && !error && (
            <>
              <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>
                {rows.length} export tank{rows.length === 1 ? "" : "s"} went Depot Out in this period across {groups.length} job{groups.length === 1 ? "" : "s"} · {quotedCount} quoted · <b style={{ color: unquoted.length ? "#C53030" : "#2E7D5B" }}>{unquoted.length} without a quote</b>.
                {" "}A job counts as quoted when any quote here, whatever its status, has it linked.
              </div>
              {unquoted.length > 0 && (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 760 }}>
                    <thead><tr><th style={TH}>Job Number</th><th style={TH}>Tanks</th><th style={TH}>Depot Out</th><th style={TH}>Customer</th><th style={TH}>POL</th><th style={TH}>POD</th><th style={TH}>Tank numbers</th></tr></thead>
                    <tbody>
                      {unquoted.map((g) => (
                        <tr key={g.jobNumber}>
                          <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{g.jobNumber}</td>
                          <td style={TD}>{g.tanks.length}</td>
                          <td style={TD}>{g.first === g.last ? g.first : `${g.first} – ${g.last}`}</td>
                          <td style={TD}>{g.customer || "—"}</td>
                          <td style={TD}>{g.pol || "—"}</td>
                          <td style={TD}>{g.pod || "—"}</td>
                          <td style={{ ...TD, fontFamily: "monospace", whiteSpace: "normal", fontSize: 12 }}>{g.tanks.map((t) => t.tankNumber).join(", ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
