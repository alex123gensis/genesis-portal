import { useState } from "react";
import { saveActivity, uploadActivityFile, KINDS, today } from "../lib/crmApi.js";
import { INPUT, BTN, PRIMARY, Field, Msg } from "../../hr/components/ui.jsx";

// Log a call / meeting / e-mail / visit / note / task on an account - with minutes, outcome, next step and follow-up.
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export default function ActivityForm({ account, accounts, contacts, activity, onSaved, onClose }) {
  const [f, setF] = useState(activity ? { ...activity, happened_at: activity.happened_at ? new Date(new Date(activity.happened_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : nowLocal() }
    : { account_id: account ? account.id : "", contact_id: "", kind: "CALL", subject: "", happened_at: nowLocal(), duration_min: "", location: "", attendees: "", minutes: "", outcome: "", next_step: "", follow_up_on: "", files: [] });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const isMeeting = f.kind === "MEETING" || f.kind === "VISIT";
  const save = async () => {
    if (!f.account_id) { setMsg("Choose the account."); return; }
    if (!f.subject.trim()) { setMsg("Give it a subject."); return; }
    setBusy(true);
    try {
      const files = [...(f.files || [])];
      if (file) files.push(await uploadActivityFile(f.account_id, file));
      const saved = await saveActivity({ ...f, happened_at: new Date(f.happened_at).toISOString(), duration_min: f.duration_min === "" ? null : Number(f.duration_min), files });
      onSaved && onSaved(saved);
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(640px, 100%)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 10 }}>{activity ? "Edit activity" : "Log an activity"}{account ? ` - ${account.name}` : ""}</div>
        <Msg text={msg} onClose={() => setMsg("")} />
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
          {!account && <Field label="Account" span><select style={INPUT} value={f.account_id} onChange={(e) => set("account_id", e.target.value)}><option value="">- choose -</option>{(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
          <Field label="Type"><select style={INPUT} value={f.kind} onChange={(e) => set("kind", e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="When"><input type="datetime-local" style={INPUT} value={f.happened_at} onChange={(e) => set("happened_at", e.target.value)} /></Field>
          <Field label="Subject" span><input style={INPUT} value={f.subject} onChange={(e) => set("subject", e.target.value)} placeholder={isMeeting ? "e.g. Quarterly review at their office" : "e.g. Rates for Nhava Sheva"} /></Field>
          <Field label="Contact"><select style={INPUT} value={f.contact_id || ""} onChange={(e) => set("contact_id", e.target.value || null)}><option value="">-</option>{(contacts || []).filter((c) => c.account_id === f.account_id).map((c) => <option key={c.id} value={c.id}>{c.name}{c.title ? ` - ${c.title}` : ""}</option>)}</select></Field>
          <Field label="Duration (minutes)"><input type="number" style={INPUT} value={f.duration_min ?? ""} onChange={(e) => set("duration_min", e.target.value)} /></Field>
          {isMeeting && <Field label="Location"><input style={INPUT} value={f.location || ""} onChange={(e) => set("location", e.target.value)} placeholder="their office / ours / online" /></Field>}
          {isMeeting && <Field label="Attendees"><input style={INPUT} value={f.attendees || ""} onChange={(e) => set("attendees", e.target.value)} placeholder="names, both sides" /></Field>}
          <Field label={isMeeting ? "Minutes of the meeting" : f.kind === "EMAIL" ? "Summary of the e-mail" : "Notes"} span><textarea style={{ ...INPUT, minHeight: isMeeting ? 140 : 80 }} value={f.minutes || ""} onChange={(e) => set("minutes", e.target.value)} placeholder={isMeeting ? "Points discussed, decisions, who does what" : ""} /></Field>
          <Field label="Outcome"><input style={INPUT} value={f.outcome || ""} onChange={(e) => set("outcome", e.target.value)} placeholder="e.g. interested, asked for rates" /></Field>
          <Field label="Next step"><input style={INPUT} value={f.next_step || ""} onChange={(e) => set("next_step", e.target.value)} placeholder="e.g. send quotation" /></Field>
          <Field label="Follow up on" hint="shows under Needs attention and in the morning e-mail"><input type="date" style={INPUT} value={f.follow_up_on || ""} min={today()} onChange={(e) => set("follow_up_on", e.target.value)} /></Field>
          <Field label="Attach a file" hint={(f.files || []).length ? `${(f.files || []).length} file(s) attached` : "minutes, presentation, agreement"}><input type="file" onChange={(e) => setFile(e.target.files && e.target.files[0])} /></Field>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}><button style={BTN} onClick={onClose}>Cancel</button><button style={PRIMARY} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></div>
      </div>
    </div>
  );
}
