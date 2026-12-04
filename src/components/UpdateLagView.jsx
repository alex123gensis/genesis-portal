import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchEventDateChanges, EVENT_DATE_FIELDS } from "../lib/tanksApi.js";
import { lagRows, byUser, byField, warningText, iso } from "../lib/updateLag.js";
import { saveWorkbook } from "../lib/saveAs.js";

const INPUT = { padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const CARD = { border: "1px solid #e0ddd3", borderRadius: 8, background: "#fff", padding: 14, marginBottom: 10 };
const BTN = (solid, color = "#231E1E") => ({ padding: "7px 11px", border: solid ? "none" : `1px solid ${color}`, borderRadius: 4, background: solid ? color : "#fff", color: solid ? "#fff" : color, fontWeight: 700, fontSize: 12, cursor: "pointer" });
const TH = { textAlign: "left", padding: "6px 8px", fontSize: 11, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e0ddd3", whiteSpace: "nowrap" };
const TD = { padding: "6px 8px", fontSize: 13, borderBottom: "1px solid #f0ede6", verticalAlign: "top" };
const R = { ...TD, textAlign: "right", whiteSpace: "nowrap" };
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

function Kpi({ label, value, sub, color }) {
  return (
    <div style={{ flex: "1 1 140px", background: "#fff", border: "1px solid #e0ddd3", borderTop: `4px solid ${color}`, borderRadius: 8, padding: "10px 12px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 12, color: "#666", marginTop: 4, fontWeight: 600 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}
const lagColor = (r) => r.early ? "#2B6CB0" : r.late ? "#C53030" : r.lag > 0 ? "#C9862A" : "#2E7D5B";

// Update Discipline (Alex, 13 Oct): "flag and report when the actual
// update is made 2 days after the original event - we need to warn the
// team". Reads the audit log for every event-date change in the window,
// compares the day it was keyed with the date keyed, and reports per user
// with a ready-to-send warning text.
export default function UpdateLagView({ onSelect }) {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(iso(new Date()));
  const [threshold, setThreshold] = useState(2);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [raw, setRaw] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [userFilter, setUserFilter] = useState("");
  const [fieldFilter, setFieldFilter] = useState("");
  const [onlyLate, setOnlyLate] = useState(true);
  const [copied, setCopied] = useState(null);

  const load = async () => {
    setLoading(true);
    try { setRaw(await fetchEventDateChanges(from, to)); setError(null); } catch (e) { setError(e.message || String(e)); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => lagRows(raw, Number(threshold) || 0).filter((r) => includeSystem || !r.system), [raw, threshold, includeSystem]);
  const users = useMemo(() => byUser(rows), [rows]);
  const fields = useMemo(() => byField(rows), [rows]);
  const counted = rows.filter((r) => !r.early);
  const late = counted.filter((r) => r.late);
  const avgLag = counted.length ? Math.round((counted.reduce((a, r) => a + r.lag, 0) / counted.length) * 10) / 10 : 0;
  const detail = rows.filter((r) => (!userFilter || r.user === userFilter) && (!fieldFilter || r.field === fieldFilter) && (!onlyLate || r.late))
    .sort((a, b) => b.lag - a.lag || b.enteredAt.localeCompare(a.enteredAt));

  const copyWarning = async (u) => {
    const text = warningText(u, from, to, Number(threshold) || 0);
    try { await navigator.clipboard.writeText(text); setCopied(u.user); setTimeout(() => setCopied(null), 2000); }
    catch { window.prompt("Copy the warning text:", text); }
  };
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(users.map((u) => ({ User: u.user, Updates: u.updates, "On time": u.onTime, Late: u.late, "Late %": u.latePct, "Entered before event": u.early, "Avg lag (days)": u.avgLag, "Worst lag (days)": u.worst, "Worst entry": u.worstRow ? `${u.worstRow.tankNumber} ${u.worstRow.fieldLabel} ${u.worstRow.eventDate} entered ${u.worstRow.enteredOn}` : "" }))), "By user");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fields.map((f) => ({ Field: f.label, Updates: f.updates, Late: f.late, "Avg lag (days)": f.avgLag }))), "By field");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.sort((a, b) => b.lag - a.lag).map((r) => ({ Tank: r.tankNumber, Field: r.fieldLabel, "Event date": r.eventDate, "Entered on": r.enteredOn, "Entered at": new Date(r.enteredAt).toLocaleString(), "Lag (days)": r.lag, Late: r.late ? "YES" : r.early ? "before event" : "", Correction: r.correction ? "yes" : "", User: r.user }))), "All updates");
    saveWorkbook(wb, `Update-Discipline-${from}-to-${to}.xlsx`);
  };

  return (
    <div>
      <div style={{ background: "#FBEAE7", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <span>Update Discipline — late inventory updates</span>
        <button onClick={exportExcel} disabled={!rows.length} style={BTN(false, "#2E7D5B")}>📊 Excel</button>
      </div>
      <p style={{ fontSize: 13, color: "#666", marginTop: 0 }}>Every event date keyed into the app (depot out, gate-in, sailing, arrival, empty in, cleaning, repair, lease / repo moves) compared with the day it was keyed. An entry made more than <b>{threshold}</b> day{Number(threshold) === 1 ? "" : "s"} after the event is <span style={{ color: "#C53030", fontWeight: 700 }}>late</span>. Dates entered before the event (planned dates) are shown in blue and not counted.</p>
      {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 10 }}>{error}</div>}

      <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", marginBottom: 12 }}>
        <label style={{ fontSize: 11, color: "#8a8578", fontWeight: 700 }}>FROM<br /><input type="date" style={INPUT} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label style={{ fontSize: 11, color: "#8a8578", fontWeight: 700 }}>TO<br /><input type="date" style={INPUT} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label style={{ fontSize: 11, color: "#8a8578", fontWeight: 700 }}>LATE AFTER (DAYS)<br /><input type="number" min="0" style={{ ...INPUT, width: 90 }} value={threshold} onChange={(e) => setThreshold(e.target.value)} /></label>
        <button onClick={load} disabled={loading} style={BTN(true)}>{loading ? "Loading…" : "Run"}</button>
        <label style={{ fontSize: 12, color: "#666" }}><input type="checkbox" checked={includeSystem} onChange={(e) => setIncludeSystem(e.target.checked)} /> include SQL / system changes</label>
        {[7, 30, 90].map((n) => <button key={n} onClick={() => { setFrom(daysAgo(n)); setTo(iso(new Date())); }} style={{ ...BTN(false), padding: "5px 8px", fontSize: 11 }}>last {n} d</button>)}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <Kpi label="Event dates entered" value={counted.length} color="#231E1E" sub={`${rows.length - counted.length} entered before the event`} />
        <Kpi label="Late updates" value={late.length} color="#C53030" sub={counted.length ? `${Math.round((late.length / counted.length) * 100)}% of entries` : ""} />
        <Kpi label="Average lag" value={`${avgLag} d`} color="#C9862A" sub="event date → keyed in" />
        <Kpi label="Users" value={users.length} color="#2B6CB0" sub={`${users.filter((u) => u.late).length} with late entries`} />
      </div>

      <div style={CARD}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>By user — who needs the warning</div>
        {users.length === 0 ? <div style={{ color: "#999", fontSize: 13 }}>No event-date updates in this period.</div> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>User</th><th style={{ ...TH, textAlign: "right" }}>Updates</th><th style={{ ...TH, textAlign: "right" }}>On time</th><th style={{ ...TH, textAlign: "right" }}>Late</th><th style={{ ...TH, textAlign: "right" }}>Late %</th><th style={{ ...TH, textAlign: "right" }}>Avg lag</th><th style={{ ...TH, textAlign: "right" }}>Worst</th><th style={TH}>Worst entry</th><th style={TH}></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.user} style={{ background: u.latePct >= 50 ? "#FFF5F5" : u.late ? "#FFFBF0" : "transparent" }}>
                    <td style={{ ...TD, fontWeight: 700 }}>{u.user}</td>
                    <td style={R}>{u.updates}</td><td style={R}>{u.onTime}</td>
                    <td style={{ ...R, color: u.late ? "#C53030" : "#2E7D5B", fontWeight: 700 }}>{u.late}</td>
                    <td style={{ ...R, color: u.latePct >= 50 ? "#C53030" : u.latePct >= 20 ? "#C9862A" : "#2E7D5B" }}>{u.latePct}%</td>
                    <td style={R}>{u.avgLag} d</td><td style={{ ...R, color: u.worst > Number(threshold) ? "#C53030" : "#444" }}>{u.worst} d</td>
                    <td style={{ ...TD, fontSize: 12, color: "#666" }}>{u.worstRow ? `${u.worstRow.tankNumber} · ${u.worstRow.fieldLabel} ${u.worstRow.eventDate} entered ${u.worstRow.enteredOn}` : "—"}</td>
                    <td style={{ ...TD, whiteSpace: "nowrap" }}>
                      <button onClick={() => { setUserFilter(u.user); setOnlyLate(true); }} style={{ ...BTN(false), padding: "3px 8px", fontSize: 11 }}>Show</button>{" "}
                      {u.late > 0 && <button onClick={() => copyWarning(u)} style={{ ...BTN(false, "#C53030"), padding: "3px 8px", fontSize: 11 }}>{copied === u.user ? "Copied ✓" : "Copy warning"}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div style={{ fontSize: 11, color: "#999", marginTop: 6 }}>"Copy warning" puts a ready-to-send message on the clipboard: the user's late entries (tank, event, date, when entered, days late) and the rule.</div>
      </div>

      <div style={CARD}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>By event type</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {fields.map((f) => (
            <button key={f.field} onClick={() => setFieldFilter(fieldFilter === f.field ? "" : f.field)} style={{ ...BTN(fieldFilter === f.field, f.late ? "#C53030" : "#2E7D5B"), padding: "4px 8px", fontSize: 11 }}>{f.label}: {f.late}/{f.updates} late · avg {f.avgLag} d</button>
          ))}
        </div>
      </div>

      <div style={CARD}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
          <span style={{ fontWeight: 700 }}>Entries ({detail.length})</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select style={INPUT} value={userFilter} onChange={(e) => setUserFilter(e.target.value)}><option value="">All users</option>{users.map((u) => <option key={u.user} value={u.user}>{u.user}</option>)}</select>
            <select style={INPUT} value={fieldFilter} onChange={(e) => setFieldFilter(e.target.value)}><option value="">All events</option>{Object.entries(EVENT_DATE_FIELDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <label style={{ fontSize: 12, color: "#666" }}><input type="checkbox" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} /> late only</label>
          </span>
        </div>
        {detail.length === 0 ? <div style={{ color: "#999", fontSize: 13 }}>Nothing to show.</div> : (
          <div style={{ overflowX: "auto", maxHeight: 520, overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Tank</th><th style={TH}>Event</th><th style={TH}>Event date</th><th style={TH}>Entered on</th><th style={{ ...TH, textAlign: "right" }}>Lag</th><th style={TH}>User</th><th style={TH}></th></tr></thead>
              <tbody>
                {detail.slice(0, 500).map((r) => (
                  <tr key={r.id}>
                    <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700, cursor: onSelect ? "pointer" : "default" }} onClick={() => onSelect && onSelect(r.tankNumber)}>{r.tankNumber}</td>
                    <td style={TD}>{r.fieldLabel}{r.correction ? <span style={{ marginLeft: 6, fontSize: 10, color: "#8a8578" }}>correction</span> : null}</td>
                    <td style={TD}>{r.eventDate}</td>
                    <td style={TD}>{r.enteredOn} <span style={{ color: "#999", fontSize: 11 }}>{new Date(r.enteredAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></td>
                    <td style={{ ...R, color: lagColor(r), fontWeight: 700 }}>{r.early ? `${r.lag} d (before event)` : `${r.lag} d`}</td>
                    <td style={{ ...TD, fontSize: 12 }}>{r.user}</td>
                    <td style={TD}>{r.late && <span style={{ background: "#C53030", color: "#fff", padding: "2px 7px", borderRadius: 10, fontSize: 10, fontWeight: 700 }}>LATE</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.length > 500 && <div style={{ fontSize: 11, color: "#999", padding: 6 }}>Showing 500 of {detail.length} — use Excel for the full list.</div>}
          </div>
        )}
      </div>
    </div>
  );
}
