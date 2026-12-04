import { useCallback, useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { autoCheckout, attendanceSummary, todayBoard, attendanceFor, correctAttendance, deleteAttendance, fmtTime, fmtDate, today, monthStart } from "../lib/hrApi.js";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Field, Card, Tile, Pill, Msg, Empty } from "./ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Attendance & reports: today's board, the period summary (hours, short days, absences, deviations), a person's
// days with HR corrections, Excel export. Managers see their team, HR / Management everyone.
const STATUS = { IN: ["In", "#2E7D5B"], OUT: ["Out", "#231E1E"], LEAVE: ["On leave", "#1f6fb2"], OFF: ["Day off", "#8a8578"], ABSENT: ["Not in", "#C53030"], WFH_PENDING: ["WFH - not in yet", "#B7791F"] };
const toLocalInput = (iso, tz) => { if (!iso) return ""; try { const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Asia/Dubai", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)); return p; } catch { return ""; } };
// "HH:MM" on a date in the office time zone -> ISO (uses the zone offset of that moment)
const fromLocal = (date, hhmm, tz) => {
  if (!hhmm) return null;
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Asia/Dubai", hour: "2-digit", minute: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(guess);
  const g = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const asIfUtc = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute);
  const offset = asIfUtc - guess.getTime();
  return new Date(guess.getTime() - offset).toISOString();
};

export default function TeamAttendanceView({ me, level, employees, settings }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [board, setBoard] = useState([]);
  const [summary, setSummary] = useState([]);
  const [person, setPerson] = useState(null);
  const [days, setDays] = useState([]);
  const [fix, setFix] = useState(null); // { date, in, out, note }
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const isHr = level === "HR" || level === "MANAGEMENT";
  const tzOf = (emp) => (((settings.attendance || {}).offices || []).find((o) => o.code === (emp && emp.office)) || {}).tz || "Asia/Dubai";

  const load = useCallback(async () => {
    try { await autoCheckout().catch(() => 0); const [b, s] = await Promise.all([todayBoard(), attendanceSummary(from, to)]); setBoard(b || []); setSummary(s || []); }
    catch (e) { setMsg(e.message); }
  }, [from, to]);
  useEffect(() => { load(); }, [load]);
  const openPerson = useCallback(async (p) => { setPerson(p); setFix(null); try { setDays(await attendanceFor(p.employee_id, from, to)); } catch (e) { setMsg(e.message); } }, [from, to]);
  useEffect(() => { if (person) openPerson(person); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveFix = async () => {
    const emp = employees.find((e) => e.id === person.employee_id); const tz = tzOf(emp);
    if (!fix.date || !fix.in) { setMsg("Date and check-in time are needed."); return; }
    setBusy("Saving…");
    try { await correctAttendance(person.employee_id, fix.date, fromLocal(fix.date, fix.in, tz), fromLocal(fix.date, fix.out, tz), fix.note); setMsg("Attendance corrected."); setFix(null); await openPerson(person); await load(); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const removeDay = async (d) => { if (!window.confirm(`Delete the record of ${fmtDate(d.work_date)}?`)) return; try { await deleteAttendance(d.id); await openPerson(person); await load(); } catch (e) { setMsg(e.message); } };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.map((s) => ({ Name: s.full_name, Office: s.office, "Expected days": s.expected_days, Present: s.present_days, "Office days": s.office_days, "From home": s.home_days, Remote: s.remote_days, Leave: Number(s.leave_days), Sick: Number(s.sick_days), Absent: s.absent_days, Hours: Number(s.total_hours), "Short hours": Number(s.short_hours), "Short days": Number(s.short_days), Late: s.late_days, Deviations: s.deviations }))), "Summary");
    if (person && days.length) {
      const emp = employees.find((e) => e.id === person.employee_id); const tz = tzOf(emp);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(days.map((d) => ({ Date: d.work_date, In: fmtTime(d.check_in, tz), Out: d.check_out ? fmtTime(d.check_out, tz) : "", Hours: d.hours === null ? "" : Number(d.hours), Where: d.in_place, Method: d.in_method, "Distance m": d.in_distance_m, Deviation: d.deviation ? "yes" : "", Note: d.deviation_note || d.notes || "" }))), (person.short_name || "Person").slice(0, 30));
    }
    saveWorkbook(wb, `Genesis-Attendance-${from}_${to}.xlsx`);
  };

  const present = board.filter((b) => b.status === "IN" || b.status === "OUT");
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Tile label="In today" value={present.length} color="#2E7D5B" sub={`${board.filter((b) => b.in_place === "HOME").length} from home`} />
        <Tile label="On leave" value={board.filter((b) => b.status === "LEAVE").length} color="#1f6fb2" />
        <Tile label="Not in" value={board.filter((b) => b.status === "ABSENT" || b.status === "WFH_PENDING").length} color="#C53030" />
        <Tile label="Still checked in" value={board.filter((b) => b.status === "IN").length} color="#B7791F" />
      </div>

      <Card title={`Today - ${fmtDate(today())}`} right={<button style={BTN} onClick={load}>Refresh</button>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 8 }}>
          {board.map((b) => (
            <div key={b.employee_id} style={{ border: "1px solid #eee", borderRadius: 6, padding: "8px 10px", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <div><div style={{ fontWeight: 700, fontSize: 13 }}>{b.short_name || b.full_name}</div><div style={{ fontSize: 11, color: "#8a8578" }}>{b.office}{b.check_in ? ` · ${fmtTime(b.check_in, b.tz)}${b.check_out ? ` - ${fmtTime(b.check_out, b.tz)}` : ""}` : ""}{b.detail ? ` · ${b.detail}` : ""}</div></div>
              <Pill text={(STATUS[b.status] || [b.status])[0]} color={(STATUS[b.status] || [0, "#8a8578"])[1]} />
            </div>
          ))}
          {!board.length && <Empty text="Nobody to show." />}
        </div>
      </Card>

      <Card title="Attendance report" right={<div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><input type="date" style={{ ...INPUT, width: 140 }} value={from} onChange={(e) => setFrom(e.target.value)} /><span style={{ fontSize: 12 }}>to</span><input type="date" style={{ ...INPUT, width: 140 }} value={to} onChange={(e) => setTo(e.target.value)} /><button style={BTN} onClick={exportExcel}>Excel</button></div>}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Name</th><th style={TH}>Office</th><th style={TH}>Expected</th><th style={TH}>Present</th><th style={TH}>Home</th><th style={TH}>Leave</th><th style={TH}>Absent</th><th style={TH}>Hours</th><th style={TH}>Short days</th><th style={TH}>Late</th><th style={TH}>Deviations</th></tr></thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.employee_id} onClick={() => openPerson(s)} style={{ cursor: "pointer", background: person && person.employee_id === s.employee_id ? "#FFF8EC" : undefined }}>
                  <td style={{ ...TD, fontWeight: 700 }}>{s.full_name}</td><td style={TD}>{s.office}</td><td style={TD}>{s.expected_days}</td><td style={TD}>{s.present_days}</td><td style={TD}>{s.home_days}</td>
                  <td style={TD}>{Number(s.leave_days)}{Number(s.sick_days) ? ` (${Number(s.sick_days)} sick)` : ""}</td>
                  <td style={{ ...TD, color: s.absent_days ? "#C53030" : undefined, fontWeight: s.absent_days ? 700 : 400 }}>{s.absent_days}</td>
                  <td style={TD}>{Number(s.total_hours).toFixed(1)}</td><td style={TD}>{Number(s.short_days).toFixed(2)}</td><td style={TD}>{s.late_days}</td><td style={TD}>{s.deviations}</td>
                </tr>
              ))}
              {!summary.length && <tr><td style={TD} colSpan={11}><Empty text="No staff in this period." /></td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>Expected = working days from the later of joining date and "attendance tracked from" ({(settings.attendance || {}).tracked_from || "-"}), excluding weekends and holidays. Short days = hours short of {(settings.attendance || {}).work_hours || 9} h / {(settings.attendance || {}).work_hours || 9}. Late = check-in after {(settings.attendance || {}).day_start || "08:30"} + 15 min. Click a row for the days.</div>
      </Card>

      {person && (
        <Card title={`${person.full_name} - ${fmtDate(from)} to ${fmtDate(to)}`} right={<div style={{ display: "flex", gap: 6 }}>{isHr && <button style={PRIMARY} onClick={() => setFix({ date: today(), in: "08:30", out: "17:30", note: "" })}>+ Correct / add a day</button>}<button style={BTN} onClick={() => setPerson(null)}>Close</button></div>}>
          {fix && (
            <div style={{ background: "#FFF8EC", border: "1px solid #C9862A", borderRadius: 6, padding: 10, marginBottom: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
                <Field label="Date"><input type="date" style={INPUT} value={fix.date} onChange={(e) => setFix({ ...fix, date: e.target.value })} /></Field>
                <Field label="Check-in (local)"><input type="time" style={INPUT} value={fix.in} onChange={(e) => setFix({ ...fix, in: e.target.value })} /></Field>
                <Field label="Check-out (local)"><input type="time" style={INPUT} value={fix.out} onChange={(e) => setFix({ ...fix, out: e.target.value })} /></Field>
                <Field label="Reason" span><input style={INPUT} value={fix.note} onChange={(e) => setFix({ ...fix, note: e.target.value })} placeholder="e.g. forgot to check out - confirmed by manager" /></Field>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button style={PRIMARY} disabled={!!busy} onClick={saveFix}>Save correction</button><button style={BTN} onClick={() => setFix(null)}>Cancel</button></div>
              <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>Corrections are marked as deviations and kept in the audit log with your name.</div>
            </div>
          )}
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Date</th><th style={TH}>In</th><th style={TH}>Out</th><th style={TH}>Hours</th><th style={TH}>Where</th><th style={TH}>Note</th><th style={TH}></th></tr></thead>
            <tbody>
              {days.map((d) => { const emp = employees.find((e) => e.id === d.employee_id); const tz = d.tz || tzOf(emp); return (
                <tr key={d.id} style={{ background: d.deviation ? "#FFF8EC" : undefined }}>
                  <td style={TD}>{fmtDate(d.work_date)}</td><td style={TD}>{fmtTime(d.check_in, tz)}</td><td style={TD}>{d.check_out ? fmtTime(d.check_out, tz) : "-"}</td><td style={TD}>{d.hours === null ? "-" : Number(d.hours).toFixed(2)}</td>
                  <td style={TD}>{d.in_place}{d.in_distance_m !== null ? ` (${d.in_distance_m} m)` : ""}{d.in_method === "MANUAL" ? " - HR" : ""}</td>
                  <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>{d.deviation_note || d.notes || ""}{d.corrected_by ? ` - ${d.corrected_by}` : ""}</td>
                  <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}>{isHr && <><button style={{ ...BTN, padding: "3px 8px" }} onClick={() => setFix({ date: d.work_date, in: toLocalInput(d.check_in, tz), out: toLocalInput(d.check_out, tz), note: "" })}>Correct</button> <button style={{ ...DANGER, padding: "3px 8px" }} onClick={() => removeDay(d)}>Delete</button></>}</td>
                </tr>); })}
              {!days.length && <tr><td style={TD} colSpan={7}><Empty text="No days recorded in this period." /></td></tr>}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
