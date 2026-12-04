import { useCallback, useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { myApprovals, leaveAction, leaveChangeAction, decideWfh, fetchLeaves, applyLeave, leaveBalance, fmtDate, today, LEAVE_TYPES, LEAVE_STATUS, HALF_OPTIONS, daysText } from "../lib/hrApi.js";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Field, Card, Pill, Msg, Empty } from "./ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Approvals (managers, HR, Management): everything waiting for me - leave, cancellations / early returns,
// work-from-home - plus the leave register (team / everyone) and HR's "record leave for someone" form.
export default function ApprovalsView({ me, level, employees, onChanged }) {
  const [queue, setQueue] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [note, setNote] = useState({});
  const [filter, setFilter] = useState({ status: "", employee: "", from: `${new Date().getFullYear()}-01-01` });
  const [rec, setRec] = useState(null); // HR: record leave for someone
  const [balOf, setBalOf] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const isHr = level === "HR" || level === "MANAGEMENT";
  const byId = Object.fromEntries((employees || []).map((e) => [e.id, e]));

  const load = useCallback(async () => {
    try { const [q, l] = await Promise.all([myApprovals(), fetchLeaves(null, filter.from)]); setQueue(q || []); setLeaves(l || []); } catch (e) { setMsg(e.message); }
  }, [filter.from]);
  useEffect(() => { load(); }, [load]);

  const act = async (item, action) => {
    const n = note[item.id] || "";
    if (action === "REJECT" && !n.trim()) { setMsg("Type a reason before rejecting."); return; }
    setBusy(item.id);
    try {
      if (item.kind === "LEAVE") await leaveAction(item.id, action, n);
      else if (item.kind === "CHANGE") await leaveChangeAction(item.id, action, n);
      else await decideWfh(item.id, action === "APPROVE", n);
      setMsg(`${action === "APPROVE" ? "Approved" : "Rejected"} - ${item.short_name || item.full_name}.`); setNote((x) => ({ ...x, [item.id]: "" })); await load(); onChanged && onChanged();
    } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const openRec = () => { setRec({ employee_id: "", leave_type: "ANNUAL", from_date: today(), to_date: today(), reason: "", half: "" }); setBalOf(null); };
  const pickRec = async (id) => { setRec((r) => ({ ...r, employee_id: id })); setBalOf(id ? await leaveBalance(id).catch(() => null) : null); };
  const saveRec = async () => {
    if (!rec.employee_id || !rec.from_date || !rec.to_date) { setMsg("Choose the person and the dates."); return; }
    setBusy("rec");
    try { const r = await applyLeave(rec.leave_type, rec.from_date, rec.half ? rec.from_date : rec.to_date, rec.reason, rec.employee_id, rec.half); setMsg(`Leave recorded for ${(byId[rec.employee_id] || {}).short_name || "staff"} - ${LEAVE_STATUS[r.status][0].toLowerCase()} (goes through the approval chain).`); setRec(null); await load(); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map((l) => ({ Name: (byId[l.employee_id] || {}).full_name || "", Type: l.leave_type, From: l.from_date, To: l.to_date, Days: Number(l.days), "Half day": l.half_day ? (l.half_day === "AM" ? "morning off" : "afternoon off") : "", Status: LEAVE_STATUS[l.status][0], Reason: l.reason || "", "Manager": l.manager_by || "", "Management": l.management_by || "", "HR consent": l.hr_by || "", "Rejected": l.reject_reason || "" }))), "Leave");
    saveWorkbook(wb, `Genesis-Leave-${today()}.xlsx`);
  };

  const shown = leaves.filter((l) => (!filter.status || (filter.status === "PENDING" ? l.status.startsWith("PENDING") : l.status === filter.status)) && (!filter.employee || l.employee_id === filter.employee));
  const typeLabel = (t) => (LEAVE_TYPES.find(([k]) => k === t) || [0, t || ""])[1];
  const onLeaveNow = leaves.filter((l) => l.status === "APPROVED" && l.from_date <= today() && l.to_date >= today());

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <Card title={`Waiting for me (${queue.length})`} right={<button style={BTN} onClick={load}>Refresh</button>}>
        {!queue.length && <Empty text="Nothing waiting for your approval." />}
        <div style={{ display: "grid", gap: 8 }}>
          {queue.map((q) => (
            <div key={q.id} style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 10, display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "start", background: q.kind === "WFH" ? "#F3F8FF" : "#fff" }}>
              <div>
                <div style={{ fontWeight: 800 }}>{q.full_name} <Pill text={q.kind === "WFH" ? "WORK FROM HOME" : q.kind === "CHANGE" ? q.extra.toUpperCase() : typeLabel(q.leave_type).toUpperCase()} color={q.kind === "WFH" ? "#1f6fb2" : q.kind === "CHANGE" ? "#B7791F" : "#2E7D5B"} /></div>
                <div style={{ fontSize: 13, marginTop: 3 }}>{fmtDate(q.from_date)}{q.to_date !== q.from_date ? ` - ${fmtDate(q.to_date)}` : ""} · {Number(q.days) === 0.5 ? "half day" : `${Number(q.days)} day${Number(q.days) === 1 ? "" : "s"}`}{q.kind === "LEAVE" && q.extra && q.extra.startsWith("Half day") ? ` (${q.extra.split(" - ")[0].replace("Half day: ", "")})` : ""}{q.kind !== "WFH" && q.kind !== "CHANGE" ? ` · ${(LEAVE_STATUS[q.status] || [q.status])[0]}` : ""}{q.kind === "WFH" ? ` · ${q.extra}` : ""}{q.kind === "LEAVE" && q.extra && q.extra.endsWith("exception") ? " · recorded by HR as an exception" : ""}</div>
                {q.reason && <div style={{ fontSize: 12, color: "#666", marginTop: 3 }}>{q.reason}</div>}
                <div style={{ fontSize: 11, color: "#8a8578", marginTop: 3 }}>requested {fmtDate(q.created_at.slice(0, 10))}{q.kind === "WFH" && q.extra === "home not verified" ? " - verify the home location in People before approving" : ""}</div>
                <input style={{ ...INPUT, marginTop: 6 }} placeholder="Note (required when rejecting)" value={note[q.id] || ""} onChange={(e) => setNote({ ...note, [q.id]: e.target.value })} />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button style={PRIMARY} disabled={busy === q.id} onClick={() => act(q, "APPROVE")}>Approve</button>
                <button style={DANGER} disabled={busy === q.id} onClick={() => act(q, "REJECT")}>Reject</button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {onLeaveNow.length > 0 && <div style={{ background: "#F3F8FF", border: "1px solid #1f6fb2", borderRadius: 6, padding: 10, fontSize: 12 }}><b>On leave today:</b> {onLeaveNow.map((l) => `${(byId[l.employee_id] || {}).short_name || "?"} (${typeLabel(l.leave_type).split(" ")[0].toLowerCase()}, back ${fmtDate(l.to_date)})`).join(" · ")}</div>}

      <Card title={isHr ? "Leave register" : "My team's leave"} right={<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <select style={{ ...INPUT, width: 160 }} value={filter.employee} onChange={(e) => setFilter({ ...filter, employee: e.target.value })}><option value="">Everyone</option>{(employees || []).filter((e) => e.active && !e.is_director).map((e) => <option key={e.id} value={e.id}>{e.short_name || e.full_name}</option>)}</select>
        <select style={{ ...INPUT, width: 140 }} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option></select>
        <input type="date" style={{ ...INPUT, width: 140 }} value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} title="leave ending on or after" />
        {isHr && <button style={BTN} onClick={openRec}>+ Record leave</button>}<button style={BTN} onClick={exportExcel}>Excel</button></div>}>
        {rec && (
          <div style={{ background: "#FFF8EC", border: "1px solid #C9862A", borderRadius: 6, padding: 10, marginBottom: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Record leave for a staff member (exception - the staff limits do not apply; it still goes through the approval chain)</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
              <Field label="Staff member"><select style={INPUT} value={rec.employee_id} onChange={(e) => pickRec(e.target.value)}><option value="">- choose -</option>{(employees || []).filter((e) => e.active && !e.is_director && !(me && e.id === me.id)).map((e) => <option key={e.id} value={e.id}>{e.short_name || e.full_name}</option>)}</select></Field>
              <Field label="Type"><select style={INPUT} value={rec.leave_type} onChange={(e) => setRec({ ...rec, leave_type: e.target.value })}>{LEAVE_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Duration"><select style={INPUT} value={rec.half} onChange={(e) => setRec({ ...rec, half: e.target.value, to_date: e.target.value ? rec.from_date : rec.to_date })}>{HALF_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label={rec.half ? "Day" : "First day"}><input type="date" style={INPUT} value={rec.from_date} onChange={(e) => setRec({ ...rec, from_date: e.target.value, to_date: rec.half || rec.to_date < e.target.value ? e.target.value : rec.to_date })} /></Field>
              {!rec.half && <Field label="Last day"><input type="date" style={INPUT} value={rec.to_date} min={rec.from_date} onChange={(e) => setRec({ ...rec, to_date: e.target.value })} /></Field>}
              <Field label="Reason" span><input style={INPUT} value={rec.reason} onChange={(e) => setRec({ ...rec, reason: e.target.value })} /></Field>
            </div>
            {balOf && <div style={{ fontSize: 12, color: "#666", marginTop: 6 }}>Balance: {Number(balOf.available).toFixed(1)} days available{Number(balOf.pending) ? `, ${Number(balOf.pending)} pending` : ""}; sick {Number(balOf.sick_used)}/{Number(balOf.sick_quota)} this year{balOf.in_probation ? "; still in probation" : ""}.</div>}
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button style={PRIMARY} disabled={busy === "rec"} onClick={saveRec}>Record</button><button style={BTN} onClick={() => setRec(null)}>Cancel</button></div>
          </div>
        )}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Name</th><th style={TH}>Type</th><th style={TH}>Dates</th><th style={TH}>Days</th><th style={TH}>Status</th><th style={TH}>Chain</th><th style={TH}>Reason</th></tr></thead>
            <tbody>
              {shown.map((l) => { const st = LEAVE_STATUS[l.status] || [l.status, "#8a8578"]; return (
                <tr key={l.id}>
                  <td style={{ ...TD, fontWeight: 700 }}>{(byId[l.employee_id] || {}).short_name || (byId[l.employee_id] || {}).full_name || "?"}</td>
                  <td style={TD}>{typeLabel(l.leave_type)}</td>
                  <td style={TD}>{fmtDate(l.from_date)}{l.to_date !== l.from_date ? ` - ${fmtDate(l.to_date)}` : ""}</td>
                  <td style={TD}>{daysText(l)}</td>
                  <td style={TD}><Pill text={st[0]} color={st[1]} /></td>
                  <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>{[l.manager_by && `mgr ${l.manager_by.split("@")[0]}`, l.management_by && `mgmt ${l.management_by.split("@")[0]}`, l.hr_by && `HR ${l.hr_by.split("@")[0]}`, l.rejected_by && `${l.status === "CANCELLED" ? "cancelled" : "rejected"} ${l.rejected_by.split("@")[0]}`].filter(Boolean).join(" → ")}</td>
                  <td style={{ ...TD, fontSize: 12, color: "#666" }}>{l.reason || ""}{l.reject_reason ? <div style={{ color: "#C53030" }}>{l.reject_reason}</div> : null}</td>
                </tr>); })}
              {!shown.length && <tr><td style={TD} colSpan={7}><Empty text="No leave matches." /></td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
