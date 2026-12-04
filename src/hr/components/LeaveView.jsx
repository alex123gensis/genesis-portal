import { useCallback, useEffect, useMemo, useState } from "react";
import { leaveBalance, applyLeave, withdrawLeave, requestLeaveChange, fetchLeaves, fetchLeaveChanges, fetchHolidays, fmtDate, today, LEAVE_TYPES, LEAVE_STATUS, HALF_OPTIONS, daysText } from "../lib/hrApi.js";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Field, Card, Tile, Pill, Msg, Empty } from "./ui.jsx";

// My Leave (everyone except directors): balance, apply, my requests, cancellation / early return, holidays.
const daysBetween = (a, b) => (a && b && b >= a ? Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000) + 1 : 0);

export default function LeaveView({ me, settings, employees, onChanged }) {
  const [bal, setBal] = useState(null);
  const [leaves, setLeaves] = useState([]);
  const [changes, setChanges] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [form, setForm] = useState({ leave_type: "ANNUAL", from_date: "", to_date: "", reason: "", half: "" });
  const [change, setChange] = useState(null); // { leave, kind, new_to_date, reason }
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const rules = settings.leave || {};

  const load = useCallback(async () => {
    if (!me) return;
    try {
      const [b, l, h] = await Promise.all([leaveBalance(me.id), fetchLeaves(me.id), fetchHolidays().catch(() => [])]);
      setBal(b); setLeaves(l || []); setHolidays(h || []);
      setChanges(await fetchLeaveChanges((l || []).map((x) => x.id)).catch(() => []));
    } catch (e) { setMsg(e.message); }
  }, [me && me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const apply = async () => {
    if (!form.from_date || !form.to_date) { setMsg("Choose the dates."); return; }
    setBusy("Sending…");
    try { const r = await applyLeave(form.leave_type, form.from_date, form.half ? form.from_date : form.to_date, form.reason, null, form.half); setMsg(`Leave request submitted (${r.half_day ? "half day" : `${Number(r.days)} day${Number(r.days) === 1 ? "" : "s"}`}) - ${LEAVE_STATUS[r.status][0].toLowerCase()}.`); setForm({ leave_type: "ANNUAL", from_date: "", to_date: "", reason: "", half: "" }); await load(); onChanged && onChanged(); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const withdraw = async (l) => { if (!window.confirm("Withdraw this request?")) return; try { await withdrawLeave(l.id); await load(); } catch (e) { setMsg(e.message); } };
  const sendChange = async () => {
    if (!change.reason.trim()) { setMsg("Give a reason."); return; }
    setBusy("Sending…");
    try { await requestLeaveChange(change.leave.id, change.kind, change.new_to_date, change.reason); setMsg(change.kind === "CANCEL" ? "Cancellation request submitted." : "Early-return request submitted."); setChange(null); await load(); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };

  const managerName = useMemo(() => { const m = me && me.reporting_manager_id ? (employees || []).find((e) => e.id === me.reporting_manager_id) : null; return m ? (m.short_name || m.full_name) : null; }, [me, employees]);
  if (!me) return <Empty text="There is no HR record for your login yet - ask HR to add you." />;
  if (me.is_director) return <Card title="Leave"><div style={{ fontSize: 13, color: "#666" }}>Directors do not take leave through the app.</div></Card>;
  const reqDays = daysBetween(form.from_date, form.to_date);
  const pendingChange = (l) => changes.find((c) => c.leave_id === l.id && c.status.startsWith("PENDING"));
  const yearHolidays = holidays.filter((h) => h.holiday_date >= today() && (!h.office || h.office === me.office));

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      {bal && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Tile label="Annual leave available" value={Number(bal.available).toFixed(1)} color="#2E7D5B" sub={bal.pending > 0 ? `${Number(bal.pending)} pending - ${Number(bal.available_after_pending).toFixed(1)} after` : `accrues ${bal.per_year} days a year`} />
          <Tile label="Opening + accrued" value={`${Number(bal.opening)} + ${Number(bal.accrued).toFixed(1)}`} color="#231E1E" sub={bal.opening_as_of ? `opening as of ${fmtDate(bal.opening_as_of)}` : "from joining date"} />
          <Tile label="Taken" value={Number(bal.used)} color="#B7791F" sub="annual + emergency, approved" />
          <Tile label="Sick leave this year" value={`${Number(bal.sick_used)} / ${Number(bal.sick_quota)}`} color="#1f6fb2" sub={bal.in_probation ? `probation until ${fmtDate(bal.probation_ends)}` : `${Number(bal.sick_paid)} full pay, then half pay`} />
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
        <Card title="Apply for leave">
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 8 }}>
            <Field label="Type" span><select style={INPUT} value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>{LEAVE_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Duration" span><select style={INPUT} value={form.half} onChange={(e) => setForm({ ...form, half: e.target.value, to_date: e.target.value ? form.from_date : form.to_date })}>{HALF_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label={form.half ? "Day" : "First day"}><input type="date" style={INPUT} value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value, to_date: form.half ? e.target.value : form.to_date && form.to_date >= e.target.value ? form.to_date : e.target.value })} /></Field>
            {!form.half && <Field label="Last day"><input type="date" style={INPUT} value={form.to_date} min={form.from_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} /></Field>}
            <Field label="Reason" span><textarea style={{ ...INPUT, minHeight: 56 }} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "#666" }}>{form.half ? "Half a day (0.5) from the same balance; check in as usual for the other half." : reqDays ? `${reqDays} calendar day${reqDays === 1 ? "" : "s"}${rules.sandwich_rule === false ? " (working days counted)" : " (weekends and holidays in between count)"}` : ""}</span>
            <button style={PRIMARY} disabled={!!busy} onClick={apply}>Submit request</button>
          </div>
          <div style={{ fontSize: 11, color: "#8a8578", marginTop: 8, lineHeight: 1.5 }}>
            Annual leave needs {rules.notice_days ?? 10} days' notice. Emergency leave (from your annual balance) starts today or tomorrow, up to {rules.emergency_max_days ?? 7} days. Sick leave after probation: {rules.sick_paid_days ?? 7} days full pay + {rules.sick_half_days ?? 7} half pay per year. A request cannot exceed your balance - apply for the excess as unpaid leave.
            Approval: {managerName ? `${managerName} (reporting manager) → ` : ""}Management {"→"} HR consent.
          </div>
        </Card>
        <Card title="Public holidays">
          {yearHolidays.length ? <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>{yearHolidays.map((h) => <tr key={h.id}><td style={TD}>{fmtDate(h.holiday_date)}</td><td style={TD}>{h.name}</td><td style={{ ...TD, color: "#8a8578" }}>{h.office || "both offices"}</td></tr>)}</tbody></table> : <Empty text="No upcoming holidays entered." />}
        </Card>
      </div>

      <Card title="My leave requests">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Type</th><th style={TH}>Dates</th><th style={TH}>Days</th><th style={TH}>Status</th><th style={TH}>Reason / notes</th><th style={TH}></th></tr></thead>
            <tbody>
              {leaves.map((l) => { const pc = pendingChange(l); const st = LEAVE_STATUS[l.status] || [l.status, "#8a8578"]; return (
                <tr key={l.id}>
                  <td style={TD}>{(LEAVE_TYPES.find(([k]) => k === l.leave_type) || [0, l.leave_type])[1]}{l.is_exception ? <div style={{ fontSize: 10, color: "#B7791F" }}>recorded by HR</div> : null}</td>
                  <td style={TD}>{fmtDate(l.from_date)}{l.to_date !== l.from_date ? ` - ${fmtDate(l.to_date)}` : ""}{l.original_to_date ? <div style={{ fontSize: 10, color: "#8a8578" }}>returned early (was to {fmtDate(l.original_to_date)})</div> : null}</td>
                  <td style={TD}>{daysText(l)}</td>
                  <td style={TD}><Pill text={st[0]} color={st[1]} />{pc ? <div style={{ fontSize: 10, color: "#B7791F", marginTop: 3 }}>{pc.kind === "CANCEL" ? "cancellation" : "early return"} {LEAVE_STATUS[pc.status][0].toLowerCase()}</div> : null}</td>
                  <td style={{ ...TD, fontSize: 12, color: "#666" }}>{l.reason || ""}{l.reject_reason ? <div style={{ color: "#C53030" }}>{l.reject_reason}{l.rejected_by ? ` - ${l.rejected_by}` : ""}</div> : null}{l.status === "APPROVED" && l.hr_by ? <div style={{ fontSize: 10, color: "#8a8578" }}>consented by {l.hr_by}</div> : null}</td>
                  <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}>
                    {l.status.startsWith("PENDING") && <button style={{ ...DANGER, padding: "3px 8px" }} onClick={() => withdraw(l)}>Withdraw</button>}
                    {l.status === "APPROVED" && !pc && today() <= l.from_date && <button style={{ ...BTN, padding: "3px 8px" }} onClick={() => setChange({ leave: l, kind: "CANCEL", new_to_date: "", reason: "" })}>Cancel leave</button>}
                    {l.status === "APPROVED" && !pc && ["ANNUAL", "EMERGENCY"].includes(l.leave_type) && today() > l.from_date && today() <= l.to_date && <button style={{ ...BTN, padding: "3px 8px" }} onClick={() => setChange({ leave: l, kind: "EARLY_RETURN", new_to_date: "", reason: "" })}>Returned early</button>}
                  </td>
                </tr>); })}
              {!leaves.length && <tr><td style={TD} colSpan={6}><Empty text="No leave requests yet." /></td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>Approved leave cannot be changed directly: send a cancellation (on or before the first day) or an early-return request after rejoining; both go through the same approval chain and the unused days return to your balance on HR consent.</div>
      </Card>

      {change && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setChange(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 8, padding: 18, width: "min(460px, 100%)" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 8 }}>{change.kind === "CANCEL" ? "Cancel approved leave" : "Early return from leave"}</div>
            <div style={{ fontSize: 13, color: "#666", marginBottom: 10 }}>{fmtDate(change.leave.from_date)} - {fmtDate(change.leave.to_date)} ({daysText(change.leave)} days)</div>
            {change.kind === "EARLY_RETURN" && <Field label="Last day you were actually on leave"><input type="date" style={INPUT} value={change.new_to_date} min={change.leave.from_date} max={change.leave.to_date} onChange={(e) => setChange({ ...change, new_to_date: e.target.value })} /></Field>}
            <Field label="Reason"><textarea style={{ ...INPUT, minHeight: 60 }} value={change.reason} onChange={(e) => setChange({ ...change, reason: e.target.value })} /></Field>
            <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end" }}><button style={BTN} onClick={() => setChange(null)}>Back</button><button style={PRIMARY} disabled={!!busy} onClick={sendChange}>Submit request</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
