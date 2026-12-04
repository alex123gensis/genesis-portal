import { useEffect, useRef, useState } from "react";
import { saveEmployee, deleteEmployee, fetchDocuments, saveDocument, deleteDocument, uploadDocumentFile, documentUrl, uploadPhoto, fetchSalary, addSalary, deleteSalary, fetchBank, saveBank, ibanValid, daysUntil, expiryTone, verifyHome, LEVELS, LEVEL_LABEL, DOC_TYPES, CHECKIN_METHODS, OFFICES } from "../lib/hrApi.js";

// One person's record: profile, documents, salary history, bank details.
// `mode` = "hr" (HR / Management editing anyone) or "self" (My Profile: personal fields only).
const INPUT = { width: "100%", padding: "8px 9px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const BTN = { padding: "7px 12px", border: "1px solid #231E1E", background: "#fff", color: "#231E1E", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 };
const PRIMARY = { ...BTN, border: "none", background: "#2E7D5B", color: "#fff" };
const TABS = [["profile", "Profile"], ["documents", "Documents"], ["salary", "Salary"], ["bank", "Bank details"]];
const PERSONAL = ["short_name", "phone", "personal_email", "address", "nationality", "date_of_birth", "gender", "emergency_contact_name", "emergency_contact_phone", "emergency_contact_relation"];
const fmtMoney = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Field({ label, children, span }) { return <div style={span ? { gridColumn: "1 / -1" } : undefined}><label style={LABEL}>{label}</label>{children}</div>; }

export default function EmployeeEditor({ employee, employees, level, me, actorEmail, mode = "hr", onClose, onSaved, onDeleted }) {
  const isNew = !employee.id;
  const canHr = mode === "hr" && (level === "HR" || level === "MANAGEMENT");
  const isMgmt = level === "MANAGEMENT";
  const isSelf = me && employee.id === me.id;
  const canAccounts = level === "MANAGEMENT" || (me && me.accounts_access);
  const [tab, setTab] = useState("profile");
  const [form, setForm] = useState({ checkin_methods: ["GPS"], user_level: "STAFF", active: true, company: "GENESIS", probation_days: 180, ...employee });
  const [docs, setDocs] = useState([]);
  const [salary, setSalary] = useState([]);
  const [bank, setBank] = useState(null);
  const [bankForm, setBankForm] = useState({ bank_name: "", account_name: "", account_number: "", iban: "", swift: "", notes: "" });
  const [docForm, setDocForm] = useState({ doc_type: "PASSPORT", title: "", number: "", issue_date: "", expiry_date: "", notes: "" });
  const [docFile, setDocFile] = useState(null);
  const [salForm, setSalForm] = useState({ effective_from: "", currency: "AED", basic: "", housing: "", transport: "", other: "", notes: "" });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const fileRef = useRef(null), photoRef = useRef(null);

  const load = async () => {
    if (isNew) return;
    try {
      const [d, s, b] = await Promise.all([fetchDocuments(employee.id), (canHr || isSelf) ? fetchSalary(employee.id).catch(() => []) : [], fetchBank(employee.id).catch(() => null)]);
      setDocs(d); setSalary(s); setBank(b); if (b) setBankForm({ bank_name: b.bank_name || "", account_name: b.account_name || "", account_number: b.account_number || "", iban: b.iban || "", swift: b.swift || "", notes: b.notes || "" });
    } catch (e) { setMsg(e.message); }
  };
  useEffect(() => { load(); }, [employee.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const editable = (k) => canHr || (isSelf && PERSONAL.includes(k)) || isMgmt;

  const save = async () => {
    if (!form.full_name || !form.email) { setMsg("Full name and login e-mail are required."); return; }
    setBusy("Saving…");
    try {
      const row = { ...form };
      if (!canHr && !isMgmt) { Object.keys(row).forEach((k) => { if (!PERSONAL.includes(k) && k !== "id" && k !== "photo_url") delete row[k]; }); }
      const saved = await saveEmployee(row);
      setForm((f) => ({ ...f, ...saved })); setMsg("Saved."); onSaved && onSaved(saved);
    } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete ${form.full_name}'s record and everything attached to it? Prefer unticking "Active employee" to keep the history.`)) return;
    setBusy("Deleting…");
    try { await deleteEmployee(form.id); onDeleted && onDeleted(form.id); } catch (e) { setMsg(e.message); setBusy(""); }
  };
  const onPhoto = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f || isNew) return;
    setBusy("Uploading photo…");
    try { const url = await uploadPhoto(form.id, f); const saved = await saveEmployee({ id: form.id, photo_url: url }); setForm((x) => ({ ...x, photo_url: saved.photo_url })); onSaved && onSaved(saved); }
    catch (err) { setMsg(err.message); } finally { setBusy(""); }
  };

  const addDoc = async () => {
    if (!docForm.doc_type) return;
    setBusy("Saving document…");
    try {
      let file_path = null, file_name = null;
      if (docFile) { file_path = await uploadDocumentFile(form.id, docFile); file_name = docFile.name; }
      await saveDocument({ ...docForm, employee_id: form.id, file_path, file_name });
      setDocForm({ doc_type: "PASSPORT", title: "", number: "", issue_date: "", expiry_date: "", notes: "" }); setDocFile(null);
      setDocs(await fetchDocuments(form.id)); setMsg("Document saved.");
    } catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const openDoc = async (d) => { try { const url = await documentUrl(d.file_path); window.open(url, "_blank"); } catch (e) { setMsg(e.message); } };
  const removeDoc = async (d) => { if (!window.confirm(`Remove ${d.doc_type} ${d.number || ""}?`)) return; try { await deleteDocument(d.id); setDocs(await fetchDocuments(form.id)); } catch (e) { setMsg(e.message); } };

  const addSal = async () => {
    if (!salForm.effective_from) { setMsg("Effective-from date is required."); return; }
    setBusy("Saving…");
    try { await addSalary({ ...salForm, employee_id: form.id, basic: Number(salForm.basic) || 0, housing: Number(salForm.housing) || 0, transport: Number(salForm.transport) || 0, other: Number(salForm.other) || 0 }); setSalary(await fetchSalary(form.id)); setSalForm({ effective_from: "", currency: "AED", basic: "", housing: "", transport: "", other: "", notes: "" }); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };
  const saveBankNow = async () => {
    if (bankForm.iban && !ibanValid(bankForm.iban)) { setMsg("IBAN check digits do not match - please re-check."); return; }
    setBusy("Saving…");
    try { const b = await saveBank({ employee_id: form.id, ...bankForm }, actorEmail); setBank(b); setMsg("Bank details saved."); }
    catch (e) { setMsg(e.message); } finally { setBusy(""); }
  };

  const managers = (employees || []).filter((e) => e.id !== form.id && e.active);
  const bankEditable = !isNew && (isMgmt || ((canHr || canAccounts) && !isSelf));

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 60, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(760px, 100%)", height: "100%", background: "#faf9f5", overflowY: "auto", padding: 18, boxSizing: "border-box", fontFamily: "Arial, sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div onClick={() => !isNew && (canHr || isSelf) && photoRef.current && photoRef.current.click()} title={isNew ? "" : "Change photo"}
              style={{ width: 56, height: 56, borderRadius: "50%", background: "#e0ddd3", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", cursor: isNew ? "default" : "pointer", fontSize: 22, fontWeight: 800, color: "#8a8578" }}>
              {form.photo_url ? <img src={form.photo_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (form.short_name || form.full_name || "?").slice(0, 1)}
            </div>
            <input ref={photoRef} type="file" accept="image/*" style={{ display: "none" }} onChange={onPhoto} />
            <div>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#231E1E" }}>{isNew ? "New staff member" : form.full_name}</div>
              <div style={{ fontSize: 12, color: "#8a8578" }}>{form.designation || ""}{form.department ? ` · ${form.department}` : ""}{!isNew ? ` · ${LEVEL_LABEL[form.user_level] || form.user_level}` : ""}{form.active === false ? " · LEFT" : ""}</div>
            </div>
          </div>
          <button onClick={onClose} style={{ ...BTN, padding: "6px 10px" }}>{"✕"}</button>
        </div>
        {!isNew && (
          <div style={{ display: "flex", gap: 0, marginBottom: 12, borderBottom: "2px solid #e0ddd3" }}>
            {TABS.filter(([k]) => k !== "salary" || canHr || isSelf).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} style={{ padding: "8px 14px", border: "none", borderBottom: tab === k ? "3px solid #F09128" : "3px solid transparent", background: "transparent", fontWeight: tab === k ? 800 : 600, fontSize: 13, cursor: "pointer", color: "#231E1E", marginBottom: -2 }}>{l}</button>
            ))}
          </div>
        )}

        {(isNew || tab === "profile") && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Field label="Full name (as in passport)"><input style={INPUT} value={form.full_name || ""} onChange={(e) => set("full_name", e.target.value)} disabled={!editable("full_name")} /></Field>
              <Field label="Short name (shown in the app)"><input style={INPUT} value={form.short_name || ""} onChange={(e) => set("short_name", e.target.value)} disabled={!editable("short_name")} /></Field>
              <Field label="Login e-mail"><input style={INPUT} value={form.email || ""} onChange={(e) => set("email", e.target.value)} disabled={!editable("email")} placeholder="name@genesistanks.com" /></Field>
              <Field label="Employee code"><input style={INPUT} value={form.employee_code || ""} onChange={(e) => set("employee_code", e.target.value)} disabled={!editable("employee_code")} /></Field>
              <Field label="Designation"><input style={INPUT} value={form.designation || ""} onChange={(e) => set("designation", e.target.value)} disabled={!editable("designation")} /></Field>
              <Field label="Department"><input style={INPUT} value={form.department || ""} onChange={(e) => set("department", e.target.value)} disabled={!editable("department")} /></Field>
              <Field label="Joining date"><input type="date" style={INPUT} value={form.joining_date || ""} onChange={(e) => set("joining_date", e.target.value)} disabled={!editable("joining_date")} /></Field>
              <Field label="Reporting manager">
                <select style={INPUT} value={form.reporting_manager_id || ""} onChange={(e) => set("reporting_manager_id", e.target.value || null)} disabled={!editable("reporting_manager_id")}>
                  <option value="">- none -</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.short_name || m.full_name}</option>)}
                </select>
              </Field>
              <Field label="User level">
                <select style={INPUT} value={form.user_level || "STAFF"} onChange={(e) => set("user_level", e.target.value)} disabled={!editable("user_level")}>
                  {LEVELS.filter((l) => l !== "MANAGEMENT" || isMgmt || form.user_level === "MANAGEMENT").map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                </select>
              </Field>
              <Field label="Flags">
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, paddingTop: 6 }}>
                  <label><input type="checkbox" checked={form.active !== false} onChange={(e) => set("active", e.target.checked)} disabled={!editable("active")} /> Active employee (untick for leavers - keeps history, blocks sign-in to HR)</label>
                  <label><input type="checkbox" checked={!!form.accounts_access} onChange={(e) => set("accounts_access", e.target.checked)} disabled={!editable("accounts_access")} /> Accounts access (bank &amp; loans pages)</label>
                  <label><input type="checkbox" checked={!!form.is_director} onChange={(e) => set("is_director", e.target.checked)} disabled={!editable("is_director")} /> Director (no attendance / leave)</label>
                </div>
              </Field>
              <Field label="Office">
                <select style={INPUT} value={form.office || "DUBAI"} onChange={(e) => set("office", e.target.value)} disabled={!editable("office")}>{OFFICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </Field>
              <Field label="Probation (days)"><input type="number" style={INPUT} value={form.probation_days ?? 180} onChange={(e) => set("probation_days", Number(e.target.value))} disabled={!editable("probation_days")} /></Field>
              <Field label="Check-in methods" span>
                <div style={{ display: "flex", gap: 14, fontSize: 13, paddingTop: 4 }}>
                  {CHECKIN_METHODS.map(([k, l]) => <label key={k}><input type="checkbox" checked={(form.checkin_methods || []).includes(k)} disabled={!editable("checkin_methods")}
                    onChange={(e) => set("checkin_methods", e.target.checked ? [...(form.checkin_methods || []), k] : (form.checkin_methods || []).filter((x) => x !== k))} /> {l}</label>)}
                </div>
              </Field>
              {!isNew && (
                <Field label="Home location (work-from-home geofence)" span>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13, paddingTop: 4 }}>
                    {form.home_lat !== null && form.home_lat !== undefined ? (
                      <>
                        <span>{Number(form.home_lat).toFixed(6)}, {Number(form.home_lng).toFixed(6)} <a href={`https://www.google.com/maps?q=${form.home_lat},${form.home_lng}`} target="_blank" rel="noreferrer" style={{ color: "#1f6fb2" }}>map</a></span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>radius <input type="number" style={{ ...INPUT, width: 80 }} value={form.home_radius_m ?? 150} onChange={(e) => set("home_radius_m", Number(e.target.value))} disabled={!canHr && !isMgmt} /> m</span>
                        {form.home_verified_at ? <span style={{ color: "#2E7D5B", fontWeight: 700 }}>Verified by {form.home_verified_by} on {String(form.home_verified_at).slice(0, 10)}</span> : <span style={{ color: "#B7791F", fontWeight: 700 }}>Not verified</span>}
                        {(canHr || isMgmt) && !isSelf && <button style={BTN} disabled={!!busy} onClick={async () => { setBusy("Saving\u2026"); try { const r = await verifyHome(form.id, !form.home_verified_at); setForm((f) => ({ ...f, ...r })); onSaved && onSaved(r); } catch (e) { setMsg(e.message); } finally { setBusy(""); } }}>{form.home_verified_at ? "Remove verification" : "Verify home location"}</button>}
                      </>
                    ) : <span style={{ color: "#8a8578" }}>Not registered yet - the person registers it from their phone under My Attendance.</span>}
                  </div>
                </Field>
              )}
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", margin: "16px 0 8px" }}>Personal &amp; emergency contact</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Field label="Mobile"><input style={INPUT} value={form.phone || ""} onChange={(e) => set("phone", e.target.value)} disabled={!editable("phone")} /></Field>
              <Field label="Personal e-mail"><input style={INPUT} value={form.personal_email || ""} onChange={(e) => set("personal_email", e.target.value)} disabled={!editable("personal_email")} /></Field>
              <Field label="Nationality"><input style={INPUT} value={form.nationality || ""} onChange={(e) => set("nationality", e.target.value)} disabled={!editable("nationality")} /></Field>
              <Field label="Date of birth"><input type="date" style={INPUT} value={form.date_of_birth || ""} onChange={(e) => set("date_of_birth", e.target.value)} disabled={!editable("date_of_birth")} /></Field>
              <Field label="Address" span><input style={INPUT} value={form.address || ""} onChange={(e) => set("address", e.target.value)} disabled={!editable("address")} /></Field>
              <Field label="Emergency contact"><input style={INPUT} value={form.emergency_contact_name || ""} onChange={(e) => set("emergency_contact_name", e.target.value)} disabled={!editable("emergency_contact_name")} /></Field>
              <Field label="Emergency phone"><input style={INPUT} value={form.emergency_contact_phone || ""} onChange={(e) => set("emergency_contact_phone", e.target.value)} disabled={!editable("emergency_contact_phone")} /></Field>
              <Field label="Relation"><input style={INPUT} value={form.emergency_contact_relation || ""} onChange={(e) => set("emergency_contact_relation", e.target.value)} disabled={!editable("emergency_contact_relation")} /></Field>
              {canHr && <Field label="HR notes" span><textarea style={{ ...INPUT, minHeight: 50 }} value={form.notes || ""} onChange={(e) => set("notes", e.target.value)} /></Field>}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={save} disabled={!!busy} style={PRIMARY}>{busy || (isNew ? "Add staff member" : "Save")}</button>
              {!isNew && isMgmt && <button onClick={remove} disabled={!!busy} style={{ ...BTN, borderColor: "#C53030", color: "#C53030" }}>Delete record</button>}
              {msg && <span style={{ fontSize: 12, color: /saved|Saved/i.test(msg) ? "#2E7D5B" : "#C53030" }}>{msg}</span>}
            </div>
          </>
        )}

        {!isNew && tab === "documents" && (
          <>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 12 }}>
              <thead><tr>{["Type", "Title / number", "Issued", "Expires", "", ""].map((h, i) => <th key={i} style={{ textAlign: "left", padding: "6px 8px", borderBottom: "2px solid #e0ddd3", fontSize: 11, color: "#8a8578" }}>{h}</th>)}</tr></thead>
              <tbody>
                {docs.map((d) => { const days = daysUntil(d.expiry_date); return (
                  <tr key={d.id}>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee", fontWeight: 700 }}>{(DOC_TYPES.find(([k]) => k === d.doc_type) || [])[1] || d.doc_type}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{d.title || ""}{d.title && d.number ? " · " : ""}{d.number || ""}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{d.issue_date || "-"}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee", color: expiryTone(d.expiry_date), fontWeight: 700 }}>{d.expiry_date || "-"}{days !== null && <div style={{ fontSize: 10, fontWeight: 400 }}>{days < 0 ? `expired ${-days} d ago` : `${days} d left`}</div>}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{d.file_path ? <button onClick={() => openDoc(d)} style={{ ...BTN, padding: "3px 8px", fontSize: 11 }}>Open</button> : <span style={{ color: "#999", fontSize: 11 }}>no file</span>}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{canHr && <button onClick={() => removeDoc(d)} style={{ ...BTN, padding: "3px 8px", fontSize: 11, border: "1px solid #ccc", color: "#C53030", fontWeight: 400 }}>Remove</button>}</td>
                  </tr>); })}
                {!docs.length && <tr><td colSpan={6} style={{ padding: 12, color: "#999" }}>No documents yet.</td></tr>}
              </tbody>
            </table>
            {canHr && (
              <div style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 10, background: "#fff" }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Add a document</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <Field label="Type"><select style={INPUT} value={docForm.doc_type} onChange={(e) => setDocForm({ ...docForm, doc_type: e.target.value })}>{DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                  <Field label="Title (optional)"><input style={INPUT} value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} /></Field>
                  <Field label="Number"><input style={INPUT} value={docForm.number} onChange={(e) => setDocForm({ ...docForm, number: e.target.value })} /></Field>
                  <Field label="Issue date"><input type="date" style={INPUT} value={docForm.issue_date} onChange={(e) => setDocForm({ ...docForm, issue_date: e.target.value })} /></Field>
                  <Field label="Expiry date"><input type="date" style={INPUT} value={docForm.expiry_date} onChange={(e) => setDocForm({ ...docForm, expiry_date: e.target.value })} /></Field>
                  <Field label="File"><input ref={fileRef} type="file" accept="application/pdf,image/*" onChange={(e) => setDocFile(e.target.files && e.target.files[0])} style={{ fontSize: 12, paddingTop: 7 }} /></Field>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
                  <button onClick={addDoc} disabled={!!busy} style={PRIMARY}>{busy || "Save document"}</button>
                  {msg && <span style={{ fontSize: 12, color: /saved/i.test(msg) ? "#2E7D5B" : "#C53030" }}>{msg}</span>}
                </div>
              </div>
            )}
          </>
        )}

        {!isNew && tab === "salary" && (canHr || isSelf) && (
          <>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 12 }}>
              <thead><tr>{["Effective from", "Basic", "Housing", "Transport", "Other", "Total", "Notes", ""].map((h, i) => <th key={i} style={{ textAlign: i >= 1 && i <= 5 ? "right" : "left", padding: "6px 8px", borderBottom: "2px solid #e0ddd3", fontSize: 11, color: "#8a8578" }}>{h}</th>)}</tr></thead>
              <tbody>
                {salary.map((s, i) => (
                  <tr key={s.id} style={{ fontWeight: i === 0 ? 700 : 400 }}>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{s.effective_from}{i === 0 ? " (current)" : ""}</td>
                    {["basic", "housing", "transport", "other", "total"].map((k) => <td key={k} style={{ padding: "6px 8px", borderBottom: "1px solid #eee", textAlign: "right" }}>{s.currency} {fmtMoney(s[k])}</td>)}
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee", color: "#666" }}>{s.notes || ""}</td>
                    <td style={{ padding: "6px 8px", borderBottom: "1px solid #eee" }}>{canHr && <button onClick={async () => { if (window.confirm("Remove this salary line?")) { await deleteSalary(s.id); setSalary(await fetchSalary(form.id)); } }} style={{ ...BTN, padding: "3px 8px", fontSize: 11, border: "1px solid #ccc", color: "#C53030", fontWeight: 400 }}>Remove</button>}</td>
                  </tr>
                ))}
                {!salary.length && <tr><td colSpan={8} style={{ padding: 12, color: "#999" }}>No salary recorded yet.</td></tr>}
              </tbody>
            </table>
            {canHr && (
              <div style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 10, background: "#fff" }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>New salary (a change adds a line; the latest line is the current salary)</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                  <Field label="Effective from"><input type="date" style={INPUT} value={salForm.effective_from} onChange={(e) => setSalForm({ ...salForm, effective_from: e.target.value })} /></Field>
                  <Field label="Currency"><select style={INPUT} value={salForm.currency} onChange={(e) => setSalForm({ ...salForm, currency: e.target.value })}>{["AED", "USD", "INR"].map((c) => <option key={c}>{c}</option>)}</select></Field>
                  <Field label="Basic"><input style={INPUT} inputMode="decimal" value={salForm.basic} onChange={(e) => setSalForm({ ...salForm, basic: e.target.value })} /></Field>
                  <Field label="Housing"><input style={INPUT} inputMode="decimal" value={salForm.housing} onChange={(e) => setSalForm({ ...salForm, housing: e.target.value })} /></Field>
                  <Field label="Transport"><input style={INPUT} inputMode="decimal" value={salForm.transport} onChange={(e) => setSalForm({ ...salForm, transport: e.target.value })} /></Field>
                  <Field label="Other"><input style={INPUT} inputMode="decimal" value={salForm.other} onChange={(e) => setSalForm({ ...salForm, other: e.target.value })} /></Field>
                  <Field label="Notes" span><input style={INPUT} value={salForm.notes} onChange={(e) => setSalForm({ ...salForm, notes: e.target.value })} /></Field>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
                  <button onClick={addSal} disabled={!!busy} style={PRIMARY}>{busy || "Add salary line"}</button>
                  {msg && <span style={{ fontSize: 12, color: "#C53030" }}>{msg}</span>}
                </div>
              </div>
            )}
          </>
        )}

        {!isNew && tab === "bank" && (
          <div style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 10, background: "#fff" }}>
            {!bankEditable && <div style={{ fontSize: 12, color: "#8a8578", marginBottom: 8 }}>{isSelf && !isMgmt ? "Your bank details are entered by HR or Accounts - ask them for a change." : "Read-only."}</div>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <Field label="Bank"><input style={INPUT} value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} disabled={!bankEditable} /></Field>
              <Field label="Account name"><input style={INPUT} value={bankForm.account_name} onChange={(e) => setBankForm({ ...bankForm, account_name: e.target.value })} disabled={!bankEditable} /></Field>
              <Field label="Account number"><input style={INPUT} value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} disabled={!bankEditable} /></Field>
              <Field label="IBAN"><input style={{ ...INPUT, borderColor: bankForm.iban && !ibanValid(bankForm.iban) ? "#C53030" : "#ccc" }} value={bankForm.iban} onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })} disabled={!bankEditable} /></Field>
              <Field label="SWIFT"><input style={INPUT} value={bankForm.swift} onChange={(e) => setBankForm({ ...bankForm, swift: e.target.value })} disabled={!bankEditable} /></Field>
              <Field label="Notes"><input style={INPUT} value={bankForm.notes} onChange={(e) => setBankForm({ ...bankForm, notes: e.target.value })} disabled={!bankEditable} /></Field>
            </div>
            {bankEditable && <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}><button onClick={saveBankNow} disabled={!!busy} style={PRIMARY}>{busy || "Save bank details"}</button>{msg && <span style={{ fontSize: 12, color: /saved/i.test(msg) ? "#2E7D5B" : "#C53030" }}>{msg}</span>}</div>}
            {bank && <div style={{ fontSize: 11, color: "#8a8578", marginTop: 8 }}>Last updated {bank.updated_at ? new Date(bank.updated_at).toLocaleString() : ""}{bank.updated_by ? ` by ${bank.updated_by}` : ""}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
