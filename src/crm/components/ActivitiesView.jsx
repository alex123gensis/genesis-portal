import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { markFollowUp, fmtDate, fmtDateTime, KINDS, KIND_ICON, today } from "../lib/crmApi.js";
import ActivityForm from "./ActivityForm.jsx";
import { INPUT, BTN, PRIMARY, TH, TD, Card, Tile, Pill, Msg, Empty } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// All activities + the "due" list (follow-ups overdue / today / this week, silent accounts) across accounts.
const ATT_LABEL = { OVERDUE: ["Overdue", "#C53030"], DUE_TODAY: ["Due today", "#B7791F"], DUE_SOON: ["This week", "#1f6fb2"], MEETING_TODAY: ["Meeting today", "#6B46C1"], SILENT: ["Not contacted", "#8a8578"] };
export default function ActivitiesView({ accounts, activities, contacts, attention, people, onOpenAccount, onChanged }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [who, setWho] = useState("");
  const [logging, setLogging] = useState(false);
  const [msg, setMsg] = useState("");
  const [attKind, setAttKind] = useState("");
  const accById = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a])), [accounts]);
  const rows = activities.filter((a) => (!kind || a.kind === kind) && (!who || a.created_by === who) && (!q.trim() || [(accById[a.account_id] || {}).name, a.subject, a.minutes, a.outcome, a.next_step, a.created_by_name].join(" ").toUpperCase().includes(q.trim().toUpperCase())));
  const att = attention.filter((x) => !attKind || x.kind === attKind);
  const counts = (k) => attention.filter((x) => x.kind === k).length;
  const done = async (id) => { try { await markFollowUp(id, true); onChanged(); } catch (e) { setMsg(e.message); } };
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((a) => ({ Date: fmtDateTime(a.happened_at), Account: (accById[a.account_id] || {}).name || "", Type: a.kind, Subject: a.subject, Contact: (contacts.find((c) => c.id === a.contact_id) || {}).name || "", By: a.created_by_name || "", Minutes: a.minutes || "", Outcome: a.outcome || "", "Next step": a.next_step || "", "Follow up": a.follow_up_on || "", Done: a.follow_up_done ? "yes" : "" }))), "Activities");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(attention.map((x) => ({ Kind: x.kind, Account: x.account, Subject: x.subject || "", Due: x.due || "", Days: x.days, Detail: x.detail || "" }))), "Needs attention");
    saveWorkbook(wb, `CRM-Activities-${today()}.xlsx`);
  };
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {Object.entries(ATT_LABEL).map(([k, [l, c]]) => <Tile key={k} label={l} value={counts(k)} color={c} onClick={() => setAttKind(attKind === k ? "" : k)} />)}
      </div>
      <Card title={`Needs attention${attKind ? ` - ${ATT_LABEL[attKind][0]}` : ""}`} right={attKind && <button style={BTN} onClick={() => setAttKind("")}>Show all</button>}>
        {!att.length && <Empty text="Nothing due - well done." />}
        <div style={{ display: "grid", gap: 4 }}>
          {att.slice(0, 80).map((x, i) => { const acc = accById[x.account_id]; const o = people.find((p) => p.id === x.owner_id); return (
            <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 8px", borderBottom: "1px solid #f0eee8", fontSize: 13 }}>
              <Pill text={ATT_LABEL[x.kind][0]} color={ATT_LABEL[x.kind][1]} />
              <span style={{ fontWeight: 700, cursor: "pointer", minWidth: 0 }} onClick={() => acc && onOpenAccount(acc)}>{x.account}</span>
              <span style={{ color: "#666", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{x.subject ? `${x.subject} - ` : ""}{x.detail}{x.due ? ` · ${fmtDate(x.due)}` : ""}{x.kind === "OVERDUE" ? ` (${x.days} d late)` : ""}</span>
              <span style={{ fontSize: 11, color: "#8a8578" }}>{o ? o.name : "unassigned"}</span>
              {x.activity_id && x.kind !== "MEETING_TODAY" && <button style={{ ...BTN, padding: "1px 7px", fontSize: 10 }} onClick={() => done(x.activity_id)}>done</button>}
            </div>); })}
          {att.length > 80 && <div style={{ fontSize: 11, color: "#8a8578" }}>+{att.length - 80} more - use the filters.</div>}
        </div>
      </Card>
      <Card title={`Activity log (${rows.length})`} right={<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" style={{ ...INPUT, width: 180 }} />
        <select style={{ ...INPUT, width: 120 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select style={{ ...INPUT, width: 140 }} value={who} onChange={(e) => setWho(e.target.value)}><option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button style={BTN} onClick={exportExcel}>Excel</button><button style={PRIMARY} onClick={() => setLogging(true)}>+ Log activity</button></div>}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>When</th><th style={TH}>Account</th><th style={TH}>Type</th><th style={TH}>Subject / minutes</th><th style={TH}>By</th><th style={TH}>Follow-up</th></tr></thead>
            <tbody>{rows.slice(0, 300).map((a) => { const acc = accById[a.account_id]; return (
              <tr key={a.id}>
                <td style={{ ...TD, whiteSpace: "nowrap", fontSize: 12 }}>{fmtDateTime(a.happened_at)}</td>
                <td style={{ ...TD, fontWeight: 700, cursor: "pointer" }} onClick={() => acc && onOpenAccount(acc)}>{acc ? acc.name : "?"}</td>
                <td style={TD}>{KIND_ICON[a.kind]} {(KINDS.find(([k]) => k === a.kind) || [0, a.kind])[1]}</td>
                <td style={{ ...TD, maxWidth: 420 }}><div style={{ fontWeight: 600 }}>{a.subject}</div>{a.minutes && <div style={{ fontSize: 12, color: "#666", whiteSpace: "pre-wrap" }}>{a.minutes.length > 220 ? a.minutes.slice(0, 220) + "…" : a.minutes}</div>}{a.next_step && <div style={{ fontSize: 12 }}><b>Next:</b> {a.next_step}</div>}</td>
                <td style={{ ...TD, fontSize: 12 }}>{a.created_by_name || ""}</td>
                <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap", color: a.follow_up_done ? "#2E7D5B" : a.follow_up_on && a.follow_up_on < today() ? "#C53030" : "#231E1E" }}>{a.follow_up_on ? `${fmtDate(a.follow_up_on)}${a.follow_up_done ? " done" : ""}` : ""}</td>
              </tr>); })}
            {!rows.length && <tr><td style={TD} colSpan={6}><Empty text="No activities logged yet." /></td></tr>}</tbody>
          </table>
        </div>
      </Card>
      {logging && <ActivityForm accounts={accounts} contacts={contacts} onClose={() => setLogging(false)} onSaved={() => { setLogging(false); onChanged(); }} />}
    </div>
  );
}
