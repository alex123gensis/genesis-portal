import { useEffect, useState } from "react";
import { fetchRepairsForTank, createRepair, updateRepairFields, fetchRepairItems, updateRepairItem, addRepairItem, removeRepairItem, uploadEstimateFile, fetchRepairPhotos, uploadRepairPhoto, approveRepair } from "../lib/tankRepairsApi.js";
import { buildRepairApprovalHTML } from "../lib/tankDocuments.js";
import ReportPreview from "./ReportPreview.jsx";
import { extractPdfText, parseRepairEstimate, normTank } from "../lib/repairPdfExtract.js";
import { readSheetGrid, parseRepairSheet } from "../lib/repairSheetExtract.js";
import { updateTankFieldWithLifecycle } from "../lib/tanksApi.js";

const INPUT = { width: "100%", padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 12.5, boxSizing: "border-box" };
const LABEL = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const BTN = (solid, color = "#231E1E") => ({ padding: "8px 12px", border: solid ? "none" : `1px solid ${color}`, borderRadius: 4, background: solid ? color : "#fff", color: solid ? "#fff" : color, fontWeight: 700, fontSize: 12, cursor: "pointer" });
const F = ({ label, children }) => <div style={{ marginBottom: 8 }}><label style={LABEL}>{label}</label>{children}</div>;
const STATUS_COLOR = { ESTIMATED: "#8a8578", APPROVED: "#2B6CB0", IN_PROGRESS: "#C9862A", COMPLETED: "#2E7D5B", REJECTED: "#C53030" };
const today = () => new Date().toISOString().slice(0, 10);
const TEMPLATE_NAMES = { family: "Sahreej / JTS / GWC", rsa: "RSA Talke", amal: "Amal", bayarea: "Bayarea", navimodal: "Navimodal / Intveen", vanmoer: "Van Moer", progeco: "Progeco", mr: "M&R (Alisan)", jadeer: "Jadeer", dlm: "DLM Coop", zodiac: "Zodiac" };
const EMPTY_ITEM = { itemNo: "", itemName: "", damageCode: "", repairCode: "", description: "", manHours: "", labourCost: "", materialCost: "", approved: true };
const lineTotal = (it) => (parseFloat(it.labourCost) || 0) + (parseFloat(it.materialCost) || 0);
const approvedTotal = (items) => items.filter((i) => i.approved !== false).reduce((s, i) => s + lineTotal(i), 0);

function ItemRow({ it, onChange, onRemove, readOnly, canApprove }) {
  const c = (k) => (e) => onChange(k, e.target.value);
  const off = it.approved === false;
  const L = ({ t, children }) => <div><div style={{ ...LABEL, marginBottom: 2 }}>{t}</div>{children}</div>;
  const money = (n) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <div style={{ border: `1px solid ${off ? "#C53030" : "#e0ddd3"}`, borderRadius: 4, padding: 8, marginBottom: 8, background: off ? "#FBEAE7" : "#fff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: off ? "#C53030" : "#2E7D5B" }}>
          <input type="checkbox" checked={it.approved !== false} disabled={!canApprove} onChange={(e) => onChange("approved", e.target.checked)} />
          {off ? "Not approved" : "Approved"}
        </label>
        {!readOnly && <button onClick={onRemove} style={{ border: "none", background: "none", color: "#C53030", cursor: "pointer", fontSize: 14 }} title="Remove line">✕</button>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "56px 1fr 90px 90px", gap: 6, marginBottom: 6 }}>
        <L t="No."><input style={INPUT} value={it.itemNo} onChange={c("itemNo")} disabled={readOnly} /></L>
        <L t="Item"><input style={INPUT} value={it.itemName} onChange={c("itemName")} disabled={readOnly} /></L>
        <L t="Damage Code"><input style={INPUT} value={it.damageCode} onChange={c("damageCode")} disabled={readOnly} /></L>
        <L t="Repair Code"><input style={INPUT} value={it.repairCode} onChange={c("repairCode")} disabled={readOnly} /></L>
      </div>
      <div style={{ marginBottom: 6 }}><L t="Description"><input style={INPUT} value={it.description} onChange={c("description")} disabled={readOnly} /></L></div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 6 }}>
        <L t="Labour Hours"><input style={INPUT} value={it.manHours ?? ""} onChange={c("manHours")} disabled={readOnly} inputMode="decimal" /></L>
        <L t="Service Cost"><input style={INPUT} value={it.labourCost ?? ""} onChange={c("labourCost")} disabled={readOnly} inputMode="decimal" /></L>
        <L t="Material Cost"><input style={INPUT} value={it.materialCost ?? ""} onChange={c("materialCost")} disabled={readOnly} inputMode="decimal" /></L>
        <L t="Total Cost"><div style={{ ...INPUT, background: "#faf9f5", fontWeight: 700, textAlign: "right" }}>{money(lineTotal(it))}</div></L>
      </div>
    </div>
  );
}

// Repairs for one tank: existing repair records (approve / start / complete /
// photos), plus a "new estimate" flow that uploads the depot's PDF, extracts
// what it can, and lets the operator correct everything before saving.
export default function RepairModal({ tank, onClose, onChanged }) {
  const [repairs, setRepairs] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [items, setItems] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");

  // new-estimate draft
  const [draft, setDraft] = useState(null); // { fields, items, file }
  const [extractNote, setExtractNote] = useState("");
  const [approvalDoc, setApprovalDoc] = useState(null); // repair record to render approval for
  const [approverName, setApproverName] = useState("");

  const load = async () => { try { setRepairs(await fetchRepairsForTank(tank.id)); } catch (e) { setError(e.message); } };
  useEffect(() => { load(); }, [tank.id]);
  useEffect(() => {
    if (!openId) return;
    Promise.all([fetchRepairItems(openId), fetchRepairPhotos(openId)]).then(([i, p]) => { setItems(i); setPhotos(p); }).catch((e) => setError(e.message));
  }, [openId]);

  const startNew = () => { setDraft({ fields: { estimateNo: "", estimateDate: today(), inDate: tank.emptyInDepotDate || tank.mtInDate || "", previousCargo: tank.product || "", currency: "", totalAmount: "", notes: "" }, items: [], file: null, prePhotos: [] }); setExtractNote(""); };

  const onFile = async (file) => {
    if (!file) return;
    setDraft((d) => ({ ...d, file }));
    const isPdf = /\.pdf$/i.test(file.name), isSheet = /\.xlsx?$/i.test(file.name);
    if (!isPdf && !isSheet) { setExtractNote("Not a PDF or Excel file — fill the details in manually."); return; }
    setBusy(isPdf ? "Reading PDF…" : "Reading spreadsheet…"); setError(null);
    try {
      const p = isPdf ? parseRepairEstimate(await extractPdfText(file), tank.tankNumber) : parseRepairSheet(await readSheetGrid(file), tank.tankNumber);
      const mismatch = p.tankNumber && p.tankNumber !== normTank(tank.tankNumber);
      setDraft((d) => ({
        ...d,
        fields: { ...d.fields, estimateNo: p.estimateNo || d.fields.estimateNo, estimateDate: p.estimateDate || d.fields.estimateDate, inDate: p.inDate || d.fields.inDate, previousCargo: p.previousCargo || d.fields.previousCargo, currency: p.currency || d.fields.currency, totalAmount: p.totalAmount ?? d.fields.totalAmount },
        items: p.items.length ? p.items : d.items,
      }));
      setExtractNote(`${p.template && p.template !== "unknown" && p.template !== "sheet" ? `Recognised ${TEMPLATE_NAMES[p.template] || p.template} format. ` : ""}Extracted ${p.items.length} line item${p.items.length === 1 ? "" : "s"} — please check every field before saving.${p.note ? " " + p.note : ""}${mismatch ? ` ⚠ The file is for ${p.tankNumber}, not this tank.` : ""}`);
      if (p.approvedDate) setDraft((d) => ({ ...d, fields: { ...d.fields, notes: `Depot shows approval date ${p.approvedDate}. ` + (d.fields.notes || "") } }));
    } catch (e) {
      setExtractNote("Couldn't read the PDF automatically — fill the details in manually. (" + (e.message || e) + ")");
    } finally { setBusy(""); }
  };

  const saveDraft = async () => {
    setBusy("Saving…"); setError(null);
    try {
      let url = "";
      if (draft.file) url = await uploadEstimateFile(tank.tankNumber, draft.file);
      const rec = await createRepair({ tankId: tank.id, tankNumber: tank.tankNumber, depot: tank.depot, depotOperator: tank.depotOperator, ...draft.fields, estimateFileUrl: url, status: "ESTIMATED" }, draft.items);
      for (const f of draft.prePhotos || []) { setBusy(`Uploading pre-repair photo ${f.name}…`); await uploadRepairPhoto(tank.tankNumber, rec.id, f, "", "PRE"); }
      setDraft(null); await load(); setOpenId(rec.id);
    } catch (e) { setError(e.message); } finally { setBusy(""); }
  };

  const setField = async (r, patch) => { try { await updateRepairFields(r.id, patch); await load(); } catch (e) { setError(e.message); } };
  const approve = async (r) => {
    const name = (r.approvedBy || approverName).trim();
    if (!name) { setError("Enter the approver's name (Approved By) before approving."); return; }
    const amount = r.approvedAmount !== "" && r.approvedAmount != null ? r.approvedAmount : approvedTotal(items);
    setBusy("Approving…"); setError(null);
    try {
      await approveRepair(r.id, name, amount);
      await load();
      const fresh = (await fetchRepairsForTank(tank.id)).find((x) => x.id === r.id);
      setApprovalDoc(fresh || r);
    } catch (e) { setError(e.message); } finally { setBusy(""); }
  };
  const reject = (r) => setField(r, { status: "REJECTED" });
  const start = async (r) => {
    const d = r.repairStartDate || today();
    await setField(r, { status: "IN_PROGRESS", repairStartDate: d });
    try { await updateTankFieldWithLifecycle(tank, "repairStartDate", d); await onChanged(); } catch (e) { setError(e.message); }
  };
  const complete = async (r) => {
    const d = r.repairEndDate || today();
    await setField(r, { status: "COMPLETED", repairEndDate: d });
    // Also drives the tank's own lifecycle: Repair End moves it to Empty Available.
    try { await updateTankFieldWithLifecycle(tank, "repairCompleteDate", d); await onChanged(); } catch (e) { setError(e.message); }
  };

  const open = repairs.find((r) => r.id === openId);
  const readOnly = open && (open.status === "COMPLETED" || open.status === "REJECTED");

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div style={{ background: "#faf9f5", borderRadius: 8, width: "min(640px, 100%)", maxHeight: "94vh", overflowY: "auto", padding: 16 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <div><div style={{ fontWeight: 700, fontSize: 15, color: "#231E1E" }}>🔧 Repairs — <span style={{ fontFamily: "monospace" }}>{tank.tankNumber}</span></div><div style={{ fontSize: 12, color: "#666" }}>{tank.depotOperator || tank.depot || "—"}</div></div>
          <button onClick={onClose} style={{ border: "1px solid #ccc", borderRadius: 4, background: "#fff", padding: "4px 9px", cursor: "pointer" }}>✕</button>
        </div>
        {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 8 }}>{error}</div>}
        {busy && <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>{busy}</div>}

        {/* ---------- New estimate draft ---------- */}
        {draft ? (
          <div style={{ border: "1px solid #F09128", borderRadius: 6, background: "#fff", padding: 12, marginBottom: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>New Repair Estimate</div>
            <F label="Depot estimate (PDF or Excel) — upload to auto-fill"><input type="file" accept=".pdf,.xls,.xlsx,image/*" style={INPUT} onChange={(e) => onFile(e.target.files[0])} /></F>
            {extractNote && <div style={{ fontSize: 12, color: extractNote.includes("⚠") ? "#C53030" : "#2E7D5B", marginBottom: 8 }}>{extractNote}</div>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <F label="Estimate No."><input style={INPUT} value={draft.fields.estimateNo} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, estimateNo: e.target.value } })} /></F>
              <F label="Estimate Date"><input type="date" style={INPUT} value={draft.fields.estimateDate} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, estimateDate: e.target.value } })} /></F>
              <F label="In Date"><input type="date" style={INPUT} value={draft.fields.inDate} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, inDate: e.target.value } })} /></F>
              <F label="Previous Cargo"><input style={INPUT} value={draft.fields.previousCargo} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, previousCargo: e.target.value } })} /></F>
              <F label="Currency"><input style={INPUT} value={draft.fields.currency} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, currency: e.target.value } })} placeholder="AED / SAR / INR…" /></F>
              <F label="Total (excl. VAT)"><input style={INPUT} value={draft.fields.totalAmount} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, totalAmount: e.target.value } })} /></F>
            </div>
            <div style={{ ...LABEL, marginTop: 4 }}>Line Items ({draft.items.length})</div>
            {draft.items.map((it, i) => (
              <ItemRow key={i} it={it} canApprove onChange={(k, v) => setDraft({ ...draft, items: draft.items.map((x, j) => j === i ? { ...x, [k]: v } : x) })} onRemove={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== i) })} />
            ))}
            <button onClick={() => setDraft({ ...draft, items: [...draft.items, { ...EMPTY_ITEM }] })} style={{ ...BTN(false), width: "100%", marginBottom: 8 }}>+ Add Line Item</button>
            <F label={`Pre-Repair Photos (${(draft.prePhotos || []).length} selected)`}>
              <input type="file" accept="image/*" multiple style={INPUT} onChange={(e) => setDraft({ ...draft, prePhotos: [...(draft.prePhotos || []), ...Array.from(e.target.files || [])] })} />
              {(draft.prePhotos || []).length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {draft.prePhotos.map((f, i) => (
                    <span key={i} style={{ fontSize: 11, background: "#faf9f5", border: "1px solid #e0ddd3", borderRadius: 4, padding: "3px 6px" }}>
                      {f.name} <button onClick={() => setDraft({ ...draft, prePhotos: draft.prePhotos.filter((_, j) => j !== i) })} style={{ border: "none", background: "none", color: "#C53030", cursor: "pointer" }}>✕</button>
                    </span>
                  ))}
                </div>
              )}
            </F>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => setDraft(null)} style={{ ...BTN(false, "#888"), flex: 1 }}>Cancel</button>
              <button onClick={saveDraft} disabled={!!busy} style={{ ...BTN(true, "#F09128"), flex: 2 }}>Save Estimate</button>
            </div>
          </div>
        ) : (
          <button onClick={startNew} style={{ ...BTN(false, "#F09128"), width: "100%", marginBottom: 12 }}>+ New Repair Estimate (upload depot PDF)</button>
        )}

        {/* ---------- Existing repairs ---------- */}
        {repairs.length === 0 && !draft && <div style={{ textAlign: "center", color: "#999", padding: 16 }}>No repairs logged for this tank yet.</div>}
        {repairs.map((r) => (
          <div key={r.id} style={{ border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", padding: 10, marginBottom: 8 }}>
            <div onClick={() => setOpenId(openId === r.id ? null : r.id)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}>
              <div>
                <div style={{ fontWeight: 700 }}>{r.estimateNo || "(no estimate no.)"} <span style={{ fontWeight: 400, color: "#666", fontSize: 12 }}>· {r.estimateDate || "—"}</span></div>
                <div style={{ fontSize: 12, color: "#666" }}>{r.depotOperator || r.depot || "—"}{r.previousCargo ? ` · ${r.previousCargo}` : ""}{r.totalAmount !== "" ? ` · ${r.currency || ""} ${Number(r.totalAmount).toLocaleString()}` : ""}</div>
              </div>
              <span style={{ background: STATUS_COLOR[r.status], color: "#fff", padding: "3px 8px", borderRadius: 4, fontSize: 11, fontWeight: 700 }}>{r.status.replace("_", " ")}</span>
            </div>
            {openId === r.id && (
              <div style={{ marginTop: 10, borderTop: "1px solid #eee", paddingTop: 10 }}>
                {r.estimateFileUrl && <div style={{ fontSize: 12, marginBottom: 8 }}><a href={r.estimateFileUrl} target="_blank" rel="noreferrer" style={{ color: "#231E1E", fontWeight: 700 }}>📎 Open depot estimate</a></div>}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <F label="Approved Amount"><input style={INPUT} value={r.approvedAmount} onChange={(e) => setField(r, { approvedAmount: e.target.value })} disabled={readOnly} /></F>
                  <F label="Approved Date"><input type="date" style={INPUT} value={r.approvedDate} onChange={(e) => setField(r, { approvedDate: e.target.value })} disabled={readOnly} /></F>
                  <F label="Approved By"><input style={INPUT} value={r.approvedBy} onChange={(e) => setField(r, { approvedBy: e.target.value })} disabled={readOnly} /></F>
                  <F label="Repair Start"><input type="date" style={INPUT} value={r.repairStartDate} onChange={(e) => setField(r, { repairStartDate: e.target.value })} disabled={readOnly} /></F>
                  <F label="Repair End"><input type="date" style={INPUT} value={r.repairEndDate} onChange={(e) => setField(r, { repairEndDate: e.target.value })} disabled={readOnly} /></F>
                  <F label="Notes"><input style={INPUT} value={r.notes} onChange={(e) => setField(r, { notes: e.target.value })} /></F>
                </div>
                {r.approvalRef && <div style={{ fontSize: 12, marginBottom: 8, color: "#2B6CB0", fontWeight: 700 }}>Approval Ref: {r.approvalRef}</div>}
                {r.status === "ESTIMATED" && <div style={{ fontSize: 12, color: "#666", marginBottom: 6 }}>Approved items total: <b>{r.currency} {approvedTotal(items).toLocaleString()}</b> ({items.filter((i) => i.approved !== false).length} of {items.length} items) — untick any line below to exclude it.</div>}
                <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
                  {r.status === "ESTIMATED" && <><button onClick={() => approve(r)} style={BTN(true, "#2B6CB0")}>✓ Approve &amp; Generate PDF</button><button onClick={() => reject(r)} style={BTN(false, "#C53030")}>Reject</button></>}
                  {r.approvalRef && <button onClick={() => setApprovalDoc(r)} style={BTN(false, "#2B6CB0")}>📄 Approval PDF</button>}
                  {r.status === "APPROVED" && <button onClick={() => start(r)} style={BTN(true, "#C9862A")}>▶ Repair Started</button>}
                  {r.status === "IN_PROGRESS" && <button onClick={() => complete(r)} style={BTN(true, "#2E7D5B")}>✓ Repair Completed</button>}
                </div>
                <div style={LABEL}>Line Items ({items.length})</div>
                {items.map((it) => (
                  <ItemRow key={it.id} it={it} readOnly={readOnly} canApprove={r.status === "ESTIMATED"}
                    onChange={async (k, v) => { setItems((xs) => xs.map((x) => x.id === it.id ? { ...x, [k]: v } : x)); try { await updateRepairItem(it.id, k, v); } catch (e) { setError(e.message); } }}
                    onRemove={async () => { try { await removeRepairItem(it.id); setItems(await fetchRepairItems(r.id)); } catch (e) { setError(e.message); } }} />
                ))}
                {!readOnly && <button onClick={async () => { try { await addRepairItem(r.id, items.length); setItems(await fetchRepairItems(r.id)); } catch (e) { setError(e.message); } }} style={{ ...BTN(false), width: "100%", marginBottom: 10 }}>+ Add Line Item</button>}
                {[["PRE", "Pre-Repair Photos"], ["POST", "Post-Repair Photos"]].map(([phase, label]) => {
                  const ph = photos.filter((p) => (p.phase || "POST") === phase);
                  return (
                    <div key={phase} style={{ marginBottom: 10 }}>
                      <div style={LABEL}>{label} ({ph.length})</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                        {ph.map((p) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.caption || ""} style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 4, border: "1px solid #ddd" }} /></a>)}
                      </div>
                      <input type="file" accept="image/*" multiple style={INPUT} onChange={async (e) => { const fs = Array.from(e.target.files || []); setBusy("Uploading photos…"); try { for (const f of fs) await uploadRepairPhoto(tank.tankNumber, r.id, f, "", phase); setPhotos(await fetchRepairPhotos(r.id)); } catch (er) { setError(er.message); } finally { setBusy(""); e.target.value = ""; } }} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
      {approvalDoc && (
        <ReportPreview
          title={`Repair Approval ${approvalDoc.approvalRef || ""} — ${tank.tankNumber}`}
          html={buildRepairApprovalHTML({ tank, repair: approvalDoc, items: openId === approvalDoc.id ? items : [], issuedDate: today() })}
          onClose={() => setApprovalDoc(null)}
        />
      )}
    </div>
  );
}
