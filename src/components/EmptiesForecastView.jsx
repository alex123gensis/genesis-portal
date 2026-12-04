// Inventory > Empties Forecast (Alex, 27 Nov 2026): "a report to a particular destination - how many tanks will be made empty
// available in the coming days; every job linked to a quote has PLY days - this helps plan the export movements".
// For every tank on its way to or at a destination, the expected empty-available date is worked out from the best fact we have:
//   returned empty (MT UC)      -> repair / cleaning complete date, else empty-in + cleaning days
//   arrived (FCL)               -> actual arrival + free time at POD + cleaning days
//   in transit                  -> ETA at POD (planned vessel ETA) + free time + cleaning, else sailing + transit from the quote
//   out of depot / gated in     -> depot-out + PLY days of the quote (free time POL + vessel wait + transit + free time POD + cleaning + storage)
import { useEffect, useMemo, useState } from "react";
import { fetchQuotePly } from "../lib/tanksApi.js";
import { buildReportHTML, downloadReportExcel } from "../lib/reports.js";
import ReportPreview from "./ReportPreview.jsx";

const CLEANING_DAYS = 5, DEFAULT_FREE_POD = 21, DEFAULT_TRANSIT = 25, DEFAULT_PLY = 60;
const MOVING = ["DEPOT OUT", "EXPORT OUT", "IN TRANSIT", "FCL", "FCL LONG ON DEMURRAGE", "MT UC", "UNDER REPAIR"];
const INPUT = { padding: "7px 9px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13 };
const CARD = { border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", padding: 12, marginBottom: 10 };
const TH = { textAlign: "left", padding: "6px 8px", fontSize: 11, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e0ddd3", whiteSpace: "nowrap" };
const TD = { padding: "6px 8px", fontSize: 13, borderBottom: "1px solid #f0ede6", verticalAlign: "top" };
const BTN = (solid) => ({ padding: "7px 12px", border: solid ? "none" : "1px solid #231E1E", borderRadius: 4, background: solid ? "#231E1E" : "#fff", color: solid ? "#fff" : "#231E1E", fontWeight: 700, fontSize: 12, cursor: "pointer" });
const iso = (d) => d.toISOString().slice(0, 10);
const parse = (s) => (s ? new Date(String(s).slice(0, 10) + "T00:00:00") : null);
const plus = (s, n) => { const d = parse(s); if (!d || isNaN(d)) return null; d.setDate(d.getDate() + n); return iso(d); };
const fmtD = (s) => (s ? new Date(s + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—");
const up = (s) => String(s || "").trim().toUpperCase();

export function expectedEmpty(t, ply) {
  const free = Number(t.freeTimeDestination) || (ply && ply.freeTimePod) || DEFAULT_FREE_POD;
  const st = t.status;
  if (st === "MT UC" || st === "UNDER REPAIR") {
    if (t.repairCompleteDate) return { date: t.repairCompleteDate, basis: "repair / cleaning complete" };
    const base = t.emptyInDepotDate || t.mtInDate || t.lastStatusChangeDate;
    return base ? { date: plus(base, CLEANING_DAYS), basis: `empty-in + ${CLEANING_DAYS} d cleaning` } : null;
  }
  if (t.emptyInDepotDate) return { date: plus(t.emptyInDepotDate, CLEANING_DAYS), basis: `empty-in + ${CLEANING_DAYS} d cleaning` };
  const arrival = t.vesselArrival || t.ataPod;
  if (arrival) return { date: plus(arrival, free + CLEANING_DAYS), basis: `arrival + ${free} d free time + ${CLEANING_DAYS} d` };
  const eta = t.etaPod || t.plannedVesselETA;
  if (eta) return { date: plus(eta, free + CLEANING_DAYS), basis: `ETA + ${free} d free time + ${CLEANING_DAYS} d` };
  const sailed = t.vesselSailingDate || t.atdPol;
  if (sailed) { const tr = (ply && ply.transitTime) || DEFAULT_TRANSIT; return { date: plus(sailed, tr + free + CLEANING_DAYS), basis: `sailed + ${tr} d transit${ply ? " (quote)" : " (assumed)"} + ${free} d free + ${CLEANING_DAYS} d` }; }
  const out = t.depotOutLifecycleDate || t.depotOutDate;
  if (out) { const p = (ply && ply.plyDays) || DEFAULT_PLY; return { date: plus(out, p), basis: `depot-out + ${p} PLY days${ply ? " (quote)" : " (assumed)"}` }; }
  return null;
}

export default function EmptiesForecastView({ tanks = [] }) {
  const [ply, setPly] = useState({}); const [dest, setDest] = useState(""); const [horizon, setHorizon] = useState(60); const [preview, setPreview] = useState(null); const [includeLate, setIncludeLate] = useState(true);
  const moving = useMemo(() => tanks.filter((t) => MOVING.includes(t.status) && !t.removedAt), [tanks]);
  useEffect(() => { const jobs = [...new Set(moving.map((t) => up(t.manualJobNumber)).filter(Boolean))]; if (jobs.length) fetchQuotePly(jobs).then(setPly).catch(() => {}); }, [moving]);
  const today = iso(new Date()); const until = plus(today, Number(horizon) || 60);
  const rows = useMemo(() => moving.map((t) => {
    const p = ply[up(t.manualJobNumber)]; const e = expectedEmpty(t, p); if (!e || !e.date) return null;
    const destination = up((t.status === "MT UC" || t.status === "UNDER REPAIR") ? (t.depot || t.pod) : (t.pod || t.depot)) || "?";
    const days = Math.round((parse(e.date) - parse(today)) / 86400000);
    return { tank: t.tankNumber, job: t.manualJobNumber || "", customer: t.customer || (p && p.customer) || "", pol: t.pol || "", destination, status: t.status, expected: e.date, days, basis: e.basis, late: days < 0 };
  }).filter(Boolean).filter((r) => (includeLate || !r.late) && r.expected <= until && (!dest || r.destination === dest)).sort((a, b) => a.expected.localeCompare(b.expected) || a.destination.localeCompare(b.destination)), [moving, ply, dest, horizon, includeLate, today, until]);
  const dests = useMemo(() => { const m = {}; moving.forEach((t) => { const d = up(t.pod || t.depot); if (d) m[d] = (m[d] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); }, [moving]);
  const weeks = useMemo(() => { const w = {}; rows.forEach((r) => { const k = r.late ? "overdue" : `w${Math.floor(r.days / 7)}`; w[k] = (w[k] || 0) + 1; }); return w; }, [rows]);
  const byDest = useMemo(() => { const m = {}; rows.forEach((r) => { (m[r.destination] ||= []).push(r); }); return Object.entries(m).sort((a, b) => b[1].length - a[1].length); }, [rows]);
  const columns = [{ key: "destination", label: "Destination" }, { key: "expected", label: "Empty available (expected)" }, { key: "days", label: "In days" }, { key: "tank", label: "Tank" }, { key: "status", label: "Status now" }, { key: "job", label: "Job" }, { key: "customer", label: "Customer" }, { key: "pol", label: "From" }, { key: "basis", label: "Basis" }];
  const title = `Empties forecast${dest ? ` - ${dest}` : ""} - next ${horizon} days`;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <select style={INPUT} value={dest} onChange={(e) => setDest(e.target.value)}><option value="">All destinations</option>{dests.map(([d, n]) => <option key={d} value={d}>{d} ({n})</option>)}</select>
        <label style={{ fontSize: 12 }}>Next <select style={INPUT} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>{[14, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n}</option>)}</select> days</label>
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={includeLate} onChange={(e) => setIncludeLate(e.target.checked)} /> include overdue (expected date already passed, tank not yet available)</label>
        <span style={{ fontSize: 12, color: "#8a8578" }}>{rows.length} tanks</span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <button style={BTN(false)} onClick={() => downloadReportExcel(title, columns, rows)} disabled={!rows.length}>Excel</button>
          <button style={BTN(false)} onClick={() => setPreview({ title, html: buildReportHTML(title, columns, rows) })} disabled={!rows.length}>PDF</button>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {[["overdue", "Overdue", "#C53030"], ["w0", "This week", "#2E7D5B"], ["w1", "Next week", "#2E7D5B"], ["w2", "Week 3", "#1f6fb2"], ["w3", "Week 4", "#1f6fb2"]].map(([k, l, c]) => (
          <div key={k} style={{ ...CARD, marginBottom: 0, minWidth: 120, borderTop: `3px solid ${c}` }}><div style={{ fontSize: 22, fontWeight: 800 }}>{weeks[k] || 0}</div><div style={{ fontSize: 11, color: "#8a8578" }}>{l}</div></div>))}
        <div style={{ ...CARD, marginBottom: 0, minWidth: 120, borderTop: "3px solid #8a8578" }}><div style={{ fontSize: 22, fontWeight: 800 }}>{rows.filter((r) => r.days >= 28).length}</div><div style={{ fontSize: 11, color: "#8a8578" }}>Later, within {horizon} d</div></div>
      </div>
      <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>Expected empty-available date per tank from the best fact on it: empty-in or cleaning complete, else arrival + free time at POD, else ETA + free time, else sailing + transit, else depot-out + the quote's PLY days (+ {CLEANING_DAYS} days cleaning in each case). "Assumed" means the job has no quote in the system, so standard days are used.</div>
      {!rows.length && <div style={CARD}>No tanks expected to become empty at {dest || "any destination"} within {horizon} days.</div>}
      {byDest.map(([d, list]) => (
        <div key={d} style={{ ...CARD, padding: 0, overflowX: "auto" }}>
          <div style={{ padding: "8px 10px", fontWeight: 800, display: "flex", gap: 10, alignItems: "center" }}>{d} <span style={{ fontSize: 12, fontWeight: 400, color: "#8a8578" }}>{list.length} tank{list.length === 1 ? "" : "s"} · next 7 days: {list.filter((r) => r.days >= 0 && r.days < 7).length} · next 30 days: {list.filter((r) => r.days >= 0 && r.days < 30).length}{list.some((r) => r.late) ? ` · overdue: ${list.filter((r) => r.late).length}` : ""}</span></div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Expected</th><th style={{ ...TH, textAlign: "right" }}>In days</th><th style={TH}>Tank</th><th style={TH}>Status now</th><th style={TH}>Job</th><th style={TH}>Customer</th><th style={TH}>From</th><th style={TH}>Basis</th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.tank}>
                <td style={{ ...TD, fontWeight: 700, color: r.late ? "#C53030" : undefined }}>{fmtD(r.expected)}</td>
                <td style={{ ...TD, textAlign: "right", color: r.late ? "#C53030" : r.days < 7 ? "#2E7D5B" : undefined }}>{r.late ? `${r.days}` : r.days}</td>
                <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{r.tank}</td><td style={TD}>{r.status}</td>
                <td style={{ ...TD, fontFamily: "monospace" }}>{r.job || "—"}</td><td style={TD}>{r.customer || "—"}</td><td style={TD}>{r.pol || "—"}</td>
                <td style={{ ...TD, fontSize: 11, color: "#666" }}>{r.basis}</td>
              </tr>))}</tbody>
          </table>
        </div>))}
      {preview && <ReportPreview title={preview.title} fileName={preview.title} html={preview.html} onClose={() => setPreview(null)} />}
    </div>
  );
}
