import { useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { ensureBLForJob, updateBLField, fetchContainers, addContainer, updateContainerField, updateContainerWeights, removeContainer, autoPopulateContainers, reopenBL, parseWeight, importContainers } from "../lib/quoteBlApi.js";
import ManagerApproval from "./ManagerApproval.jsx";
import { fetchTanksForJob } from "../lib/quotesApi.js";
import { quoteJobNumbers, blFileName } from "../lib/quoteLogic.js";
import { buildBillOfLadingHTML } from "../lib/blDocument.js";
import ReportPreview from "./ReportPreview.jsx";
import InvoicePanel from "./InvoicePanel.jsx";
import { fetchInvoicesForJob, rollupDetail } from "../lib/invoiceApi.js";
import { componentsFor } from "../lib/invoiceApi.js";
import AgentBlPanel from "./AgentBlPanel.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

const INPUT_STYLE = { width: "100%", padding: "8px 9px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL_STYLE = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };

function Field({ label, children }) {
  return <div style={{ marginBottom: 10 }}><label style={LABEL_STYLE}>{label}</label>{children}</div>;
}

// Bills of Lading for a Confirmed export quote - ONE PER LINKED JOB since
// 25 Sep (migration 026): jobs on one quote can ship on different vessels
// with different tanks. A quote with no job yet gets a single unassigned
// BL, adopted by the first job when it is linked.
export default function BillOfLading({ quote, podRebates, focusJob = "", onOpenJob }) {
  const jobs = quoteJobNumbers(quote);
  const [activeJob, setActiveJob] = useState(jobs.includes(focusJob) ? focusJob : (jobs[0] || null));
  const boxRef = useRef(null);
  useEffect(() => { if (focusJob && jobs.includes(focusJob)) { setActiveJob(focusJob); setTimeout(() => boxRef.current && boxRef.current.scrollIntoView({ behavior: "smooth", block: "start" }), 300); } }, [focusJob]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!jobs.includes(activeJob)) setActiveJob(jobs[0] || null); }, [jobs.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={boxRef} style={{ border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", padding: 12, marginBottom: 16 }}>
      <div style={{ fontWeight: 700, color: "#231E1E", marginBottom: 8 }}>Bill of Lading{jobs.length > 1 ? ` - ${jobs.length} jobs, one BL each` : ""}</div>
      {jobs.length > 1 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {jobs.map((j) => (
            <button key={j} type="button" onClick={() => setActiveJob(j)}
              style={{ padding: "6px 10px", borderRadius: 4, fontSize: 12, fontWeight: 700, fontFamily: "monospace", cursor: "pointer",
                border: `1px solid ${j === activeJob ? "#231E1E" : "#ccc"}`, background: j === activeJob ? "#231E1E" : "#fff", color: j === activeJob ? "#fff" : "#231E1E" }}>
              {j}
            </button>
          ))}
        </div>
      )}
      <BLEditor key={`${quote.id}:${activeJob || ""}`} quote={quote} jobNumber={activeJob} podRebates={podRebates} showInvoices={false} onNeedInvoice={() => onOpenJob && onOpenJob(activeJob, "invoices")} />
    </div>
  );
}

// The editor for one BL (one job). Vessel / voyage live on the BL itself,
// seeded from the quote's Vessel Details when the BL is first created.
// showInvoices=false (job page, 16 Nov - Alex: "the invoice section under BL is crowding the page"): no invoice box here;
// Finalize BL reads the job's invoices itself and, when the freight invoice is missing, offers to open the invoice
// section (onNeedInvoice) instead.
export function BLEditor({ quote, jobNumber, podRebates, showInvoices = true, onNeedInvoice }) {
  const [invoice, setInvoice] = useState(undefined); // undefined = not loaded, null = none
  const [bl, setBl] = useState(null);
  const [containers, setContainers] = useState([]);
  const [jobTanks, setJobTanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);

  const [error, setError] = useState(null);
  // Save failures used to vanish (async onChange, no catch): the page kept the
  // typed text, the database did not - see 26 Oct GCTKLFMUN2604415. Now every
  // write reports here, per container row and in a banner.
  const [saveErr, setSaveErr] = useState("");
  const [rowErr, setRowErr] = useState({});       // containerId -> message
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteMsg, setPasteMsg] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [importing, setImporting] = useState(false);
  const fileRef = useRef(null);
  const tankJobs = jobNumber ? [jobNumber] : quoteJobNumbers(quote);

  const load = async () => {
    try {
      const blRow = await ensureBLForJob(quote, jobNumber);
      const containerRows = await fetchContainers(blRow.id);
      setBl(blRow);
      setContainers(containerRows);
      // The container picker offers the tanks of THIS job only.
      if (tankJobs.length) {
        const perJob = await Promise.all(tankJobs.map((j) => fetchTanksForJob(j)));
        setJobTanks(perJob.flat().map((t) => t.tank_number));
      }
    } catch (e) {
      setError(e.message || String(e));
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [quote.id, jobNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  // Writes are debounced per field (one write with the final value instead of
  // one per keystroke, which could land out of order) and FLUSHED before any
  // reload from the database - add / remove row, auto-fill, paste, finalize.
  // 27 Oct: a weight typed on tank 1 "disappeared" when the next row was added,
  // because the add reloaded the list before tank 1's value was stored.
  const pendingRef = useRef(new Map()); // key -> { timer, run }
  const schedule = (key, run) => {
    const prev = pendingRef.current.get(key);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => { pendingRef.current.delete(key); run(); }, 400);
    pendingRef.current.set(key, { timer, run });
  };
  const flushPending = async () => {
    const entries = Array.from(pendingRef.current.entries());
    pendingRef.current.clear();
    for (const [, { timer, run }] of entries) { clearTimeout(timer); await run(); }
  };
  useEffect(() => () => { flushPending(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (field, value) => {
    setBl((b) => ({ ...b, [field]: value }));
    return new Promise((resolve) => schedule(`bl:${field}`, async () => {
      try { await updateBLField(bl.id, field, value); setSaveErr(""); }
      catch (e) { setSaveErr(`Not saved (${field}): ${e.message || e}`); }
      resolve();
    }));
  };
  // Immediate (not debounced) write for discrete changes such as status.
  const setNow = async (field, value) => {
    setBl((b) => ({ ...b, [field]: value }));
    try { await updateBLField(bl.id, field, value); setSaveErr(""); }
    catch (e) { setSaveErr(`Not saved (${field}): ${e.message || e}`); throw e; }
  };

  const setContainerField = (containerId, field, value) => {
    setContainers((cs) => cs.map((c) => (c.id === containerId ? { ...c, [field]: value } : c)));
    schedule(`c:${containerId}:${field}`, async () => {
      try {
        await updateContainerField(containerId, field, value);
        setRowErr((m) => { if (!m[containerId]) return m; const n = { ...m }; delete n[containerId]; return n; });
      } catch (e) {
        setRowErr((m) => ({ ...m, [containerId]: e.message || String(e) }));
      }
    });
  };
  // On leaving a weight field, show the number that was actually stored.
  const normaliseWeight = (containerId, field) => {
    setContainers((cs) => cs.map((c) => {
      if (c.id !== containerId) return c;
      const n = parseWeight(c[field]);
      return n === null ? c : { ...c, [field]: n };
    }));
  };

  // Paste weights for every container at once - from the shipper's packing
  // list. Accepts lines "TANK NET GROSS", "TANK, NET, GROSS", or just
  // "NET GROSS" in container order; units and thousands separators are fine.
  const applyPaste = async () => {
    const lines = pasteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const byTank = new Map(containers.map((c) => [String(c.containerNo || "").toUpperCase().replace(/\s+/g, ""), c]));
    const updates = []; const unknown = []; let idx = 0;
    for (const line of lines) {
      const tankMatch = line.match(/[A-Z]{4}\s?\d{6,7}/i);
      let rest = line;
      let target = null;
      if (tankMatch) {
        const key = tankMatch[0].toUpperCase().replace(/\s+/g, "");
        target = byTank.get(key) || null;
        if (!target) { unknown.push(key); continue; }
        rest = line.slice(tankMatch.index + tankMatch[0].length);
      } else {
        target = containers[idx] || null;
        if (!target) break;
      }
      idx += 1;
      // drop thousands-separator commas ("18,320") before splitting on commas / spaces
      const nums = rest.replace(/,(?=\d{3}(\D|$))/g, "").split(/[\s,;\t|]+/).map((x) => parseWeight(x)).filter((n) => n !== null);
      if (!nums.length) continue;
      updates.push({ id: target.id, netWeight: nums[0], grossWeight: nums.length > 1 ? nums[1] : undefined });
    }
    if (!updates.length) { setPasteMsg("Nothing recognised - one container per line, e.g. SLZU2825593 18320 21920"); return; }
    await flushPending();
    const failed = await updateContainerWeights(updates);
    setContainers(await fetchContainers(bl.id));
    setPasteMsg(`${updates.length - failed.length} container${updates.length - failed.length === 1 ? "" : "s"} updated` +
      (failed.length ? `, ${failed.length} failed` : "") + (unknown.length ? `; not on this BL: ${unknown.join(", ")}` : ""));
    if (!failed.length && !unknown.length) { setPasteOpen(false); setPasteText(""); }
  };

  // Excel / CSV upload of the container list. Columns are found by header
  // (container / tank, seal, net, gross - any order, extra columns ignored);
  // without a header row the first four columns are taken in that order.
  const sheetRows = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.onload = () => {
      try {
        const wb = XLSX.read(reader.result, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        resolve(XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }));
      } catch (e) { reject(e); }
    };
    reader.readAsArrayBuffer(file);
  });
  const mapColumns = (aoa) => {
    const isTank = (v) => /^[A-Z]{4}\s?\d{6,7}$/i.test(String(v || "").trim());
    const headerIdx = aoa.findIndex((r) => r.some((v) => /container|tank|seal|net|gross|weight/i.test(String(v))));
    let cols = { containerNo: 0, sealNo: 1, netWeight: 2, grossWeight: 3 };
    let start = 0;
    if (headerIdx >= 0 && headerIdx < 10) {
      const h = aoa[headerIdx].map((v) => String(v || "").toLowerCase());
      const find = (re) => h.findIndex((x) => re.test(x));
      const c = find(/container|tank|unit|equipment|cntr/); const sl = find(/seal/);
      const n = find(/net/); const g = find(/gross|vgm/);
      cols = { containerNo: c >= 0 ? c : 0, sealNo: sl, netWeight: n, grossWeight: g };
      start = headerIdx + 1;
    }
    return aoa.slice(start)
      .filter((r) => isTank(r[cols.containerNo]))
      .map((r) => ({
        containerNo: String(r[cols.containerNo]).trim().toUpperCase().replace(/\s+/g, ""),
        sealNo: cols.sealNo >= 0 ? r[cols.sealNo] : undefined,
        netWeight: cols.netWeight >= 0 ? r[cols.netWeight] : undefined,
        grossWeight: cols.grossWeight >= 0 ? r[cols.grossWeight] : undefined,
      }));
  };
  const onImportFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true); setImportMsg("");
    try {
      const aoa = await sheetRows(file);
      const rows = mapColumns(aoa);
      if (!rows.length) { setImportMsg("No container rows found - need a column with tank numbers like SLZU2825593, plus seal / net / gross columns."); return; }
      const notOnJob = jobTanks.length ? rows.filter((r) => !jobTanks.includes(r.containerNo) && !containers.some((c) => c.containerNo === r.containerNo)) : [];
      if (notOnJob.length && !confirm(`${notOnJob.length} container${notOnJob.length === 1 ? " is" : "s are"} not on job ${jobNumber || ""}:\n${notOnJob.slice(0, 8).map((r) => r.containerNo).join(", ")}${notOnJob.length > 8 ? " ..." : ""}\n\nAdd them to this BL anyway?`)) {
        const keep = rows.filter((r) => !notOnJob.includes(r));
        if (!keep.length) { setImportMsg("Nothing imported."); return; }
        rows.length = 0; rows.push(...keep);
      }
      await flushPending();
      const res = await importContainers(bl.id, rows);
      setContainers(await fetchContainers(bl.id));
      setImportMsg(`${res.updated} updated, ${res.added} added${res.failed.length ? `, ${res.failed.length} failed (${res.failed.slice(0, 3).map((f) => `${f.containerNo}: ${f.error}`).join("; ")})` : ""}`);
    } catch (err) {
      setImportMsg("Import failed: " + (err.message || String(err)));
    } finally { setImporting(false); }
  };
  const downloadTemplate = () => {
    const rows = [["Container No", "Seal No", "Net Weight (KGS)", "Gross Weight (KGS)"]];
    const src = containers.filter((c) => c.containerNo).length ? containers.filter((c) => c.containerNo) : jobTanks.map((tn) => ({ containerNo: tn, sealNo: "", netWeight: "", grossWeight: "" }));
    src.forEach((c) => rows.push([c.containerNo, c.sealNo || "", c.netWeight || "", c.grossWeight || ""]));
    if (rows.length === 1) rows.push(["SLZU2825593", "4301026", 18320, 21920]);
    const ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = [{ wch: 16 }, { wch: 14 }, { wch: 18 }, { wch: 18 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Containers");
    saveWorkbook(wb, `BL-containers-${bl.blNumber || jobNumber || "template"}.xlsx`);
  };

  // Containers read from the agent's BL go into the container list (invoice tank count + records).
  const importFromAgentBl = async (rows) => {
    if (!rows || !rows.length) return;
    await flushPending();
    const res = await importContainers(bl.id, rows);
    setContainers(await fetchContainers(bl.id));
    setImportMsg(`${res.updated} updated, ${res.added} added from the agent's BL`);
  };

  const addRow = async () => {
    await flushPending();
    await addContainer(bl.id, containers.length);
    setContainers(await fetchContainers(bl.id));
  };
  const removeRow = async (containerId) => {
    await flushPending();
    await removeContainer(containerId);
    setContainers(await fetchContainers(bl.id));
  };

  const autoFillFromJob = async () => {
    if (!tankJobs.length) return;
    setAutoFilling(true);
    try {
      const perJob = await Promise.all(tankJobs.map((j) => fetchTanksForJob(j)));
      const tankNumbers = perJob.flat().map((t) => t.tank_number);
      setJobTanks(tankNumbers);
      await flushPending();
      await autoPopulateContainers(bl.id, tankNumbers);
      setContainers(await fetchContainers(bl.id));
    } finally {
      setAutoFilling(false);
    }
  };

  // A finalized BL can be reopened as a draft (1 Oct) - but only by a
  // manager: the prompt asks for the manager's name and password and the
  // database does the check (migration 029). Who reopened it is recorded.
  const [reopenOpen, setReopenOpen] = useState(false);
  const doReopen = async (manager, password) => {
    await reopenBL(bl.id, manager, password);
    setBl((b) => ({ ...b, blStatus: "DRAFT", finalizedAt: "" }));
    setReopenOpen(false);
  };

  const finalize = async () => {
    // Flush typed values, then re-read what the database holds and refuse to
    // finalise on top of unsaved or missing weights - the FINAL document
    // prints stored values.
    await flushPending();
    const stored = await fetchContainers(bl.id);
    const agent = bl.issuedBy === "AGENT";
    if (agent) {
      const missing = [!bl.agentBlUrl && "the agent's BL file", !bl.blNumber && "the BL number", !bl.sailingDate && "the sailing date"].filter(Boolean);
      if (missing.length) { alert(`Agent-issued BL: please add ${missing.join(", ")} before finalising.`); return; }
    }
    const noWeight = agent ? [] : stored.filter((c) => c.netWeight === "" || c.netWeight === null || c.grossWeight === "" || c.grossWeight === null);
    const pending = Object.keys(rowErr).length;
    if (pending) { alert(`${pending} container row${pending === 1 ? " has" : "s have"} a value that could not be saved (marked in red). Fix them before finalising.`); return; }
    if (stored.length && noWeight.length) {
      const ok = confirm(`${noWeight.length} of ${stored.length} containers have no net / gross weight saved:\n${noWeight.slice(0, 8).map((c) => c.containerNo || "(blank)").join(", ")}${noWeight.length > 8 ? " ..." : ""}\n\nFinalise anyway? The BL will print "—" for them.`);
      if (!ok) return;
    }
    setContainers(stored);
    // Invoice control (6 Nov): a FINAL BL needs the job's invoice recorded (or waived with a reason).
    // 047: before a FINAL BL the freight invoice (sell per tank) must be recorded or waived; demurrage may follow
    // later. A lease job has no freight - any invoice or waiver on it will do here.
    if (jobNumber) {
      let inv = invoice;
      if (!showInvoices) { try { inv = rollupDetail(quote, await fetchInvoicesForJob(jobNumber), podRebates || {}); } catch (e) { alert("Could not check the job's invoices: " + (e.message || e)); return; } }
      const covered = inv && inv.covered ? inv.covered : new Set();
      const needFreight0 = componentsFor(quote, podRebates).some((c) => c.key === "FREIGHT");
      if (!showInvoices && (needFreight0 ? !covered.has("FREIGHT") : !covered.size)) {
        const what = needFreight0 && covered.size ? `The freight invoice (sell per tank) for job ${jobNumber} is not recorded yet.` : `No invoice is recorded for job ${jobNumber} yet.`;
        if (confirm(`${what}\n\nThe BL can be finalised only after the invoice is created on the job page (Jobs > job > Invoices > + Freight invoice > Issue) or an invoice raised outside the app is uploaded there.\n\nOpen the invoice section now?`) && onNeedInvoice) onNeedInvoice();
        return;
      }
      if (!showInvoices && inv && inv.mismatch && !confirm(`An invoice for ${jobNumber} does not match the quote. Finalise anyway?`)) return;
      if (!showInvoices) { try { await setNow("blStatus", "FINAL"); await updateBLField(bl.id, "finalizedAt", new Date().toISOString()); } catch (e) { alert("Could not finalise: " + (e.message || e)); } return; }
      const needFreight = componentsFor(quote, podRebates).some((c) => c.key === "FREIGHT");
      if (needFreight ? !covered.has("FREIGHT") : !covered.size) { alert(`${needFreight && covered.size ? "The freight invoice (sell per tank)" : "No invoice"} for job ${jobNumber} is not recorded. Record it in the Invoices box above (or waive it with a reason) before finalising the BL.`); return; }
      if (invoice && invoice.mismatch && !confirm(`An invoice for ${jobNumber} does not match the quote. Finalise anyway?`)) return;
    }
    try {
      await setNow("blStatus", "FINAL");
      await updateBLField(bl.id, "finalizedAt", new Date().toISOString());
    } catch (e) { alert("Could not finalise: " + (e.message || e)); }
  };

  if (error) return (
    <div style={{ color: "#C53030", padding: 12, fontSize: 13 }}>
      Could not open this Bill of Lading: {error}
      {/job_number|vessel_name/i.test(error) && <div style={{ marginTop: 6, color: "#8a8578" }}>The database is missing the per-job BL columns - run Quotes migration 026 and reload.</div>}
    </div>
  );
  if (loading || !bl) return <div style={{ color: "#999", padding: 12 }}>Loading Bill of Lading…</div>;

  const isFinal = bl.blStatus === "FINAL";
  const readOnly = isFinal;
  const isTranshipment = bl.routing === "Transhipment";
  const wNum = (v) => parseWeight(v);
  const totalNet = containers.reduce((s, c) => s + (wNum(c.netWeight) || 0), 0);
  const totalGross = containers.reduce((s, c) => s + (wNum(c.grossWeight) || 0), 0);
  const weighed = containers.filter((c) => wNum(c.netWeight) !== null && wNum(c.grossWeight) !== null).length;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 12, color: "#8a8578" }}>{jobNumber ? <>Job <b style={{ fontFamily: "monospace", color: "#231E1E" }}>{jobNumber}</b></> : "No job linked yet - this BL will attach to the first job you link"}</div>
        <span style={{ background: isFinal ? "#2E7D5B" : "#8a8578", color: "#fff", padding: "3px 8px", borderRadius: 4, fontSize: 11, fontWeight: 700 }}>{bl.blStatus}</span>
      </div>

      <div style={{ fontSize: 11, fontWeight: 700, color: "#8a8578", margin: "4px 0 6px", textTransform: "uppercase", letterSpacing: "0.04em" }}>Vessel for this BL</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field label="Vessel Name"><input style={INPUT_STYLE} value={bl.vesselName} onChange={(e) => set("vesselName", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Voyage No."><input style={INPUT_STYLE} value={bl.voyageNo} onChange={(e) => set("voyageNo", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Carrier"><input style={INPUT_STYLE} value={bl.carrier} onChange={(e) => set("carrier", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Routing">
          <select style={INPUT_STYLE} value={bl.routing || "Direct"} onChange={(e) => set("routing", e.target.value)} disabled={readOnly}>
            <option value="Direct">Direct</option><option value="Transhipment">Transhipment</option>
          </select>
        </Field>
      </div>
      {isTranshipment && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field label="Transhipment Port"><input style={INPUT_STYLE} value={bl.transhipmentPort} onChange={(e) => set("transhipmentPort", e.target.value)} disabled={readOnly} /></Field>
          <Field label="Connection Carrier"><input style={INPUT_STYLE} value={bl.transhipmentCarrier} onChange={(e) => set("transhipmentCarrier", e.target.value)} disabled={readOnly} /></Field>
          <Field label="Connection Vessel Name"><input style={INPUT_STYLE} value={bl.transhipmentVesselName} onChange={(e) => set("transhipmentVesselName", e.target.value)} disabled={readOnly} /></Field>
          <Field label="Connection Voyage No."><input style={INPUT_STYLE} value={bl.transhipmentVoyageNo} onChange={(e) => set("transhipmentVoyageNo", e.target.value)} disabled={readOnly} /></Field>
        </div>
      )}
      <div style={{ fontSize: 11, fontWeight: 700, color: "#8a8578", margin: "6px 0 6px", textTransform: "uppercase", letterSpacing: "0.04em" }}>Parties and ports</div>

      {isFinal && (
        <div style={{ fontSize: 12, color: "#8a8578", marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span>🔒 Finalized {bl.finalizedAt ? new Date(bl.finalizedAt).toLocaleString() : ""} — no further edits.</span>
          <button type="button" onClick={() => setReopenOpen(true)} style={{ padding: "4px 10px", border: "1px solid #C53030", color: "#C53030", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 11, fontWeight: 700 }}>Reopen as Draft</button>
        </div>
      )}
      {reopenOpen && (
        <ManagerApproval
          title="Manager approval needed"
          description={`Reopening BL ${bl.blNumber || ""} makes it editable again and it prints as DRAFT until finalized once more. The reopen is recorded under the manager's name.`}
          actionLabel="Reopen as Draft"
          onApprove={doReopen}
          onCancel={() => setReopenOpen(false)}
        />
      )}

      {/* Who issues this BL (Quotes 045): Genesis builds it here, or the agent at POL issues it and we file theirs. */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "10px 0", flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em" }}>BL issued by</span>
        {[["GENESIS", "Genesis (build it here)"], ["AGENT", "Agent at POL (upload theirs)"]].map(([k, l]) => (
          <button key={k} type="button" disabled={readOnly} onClick={() => setNow("issuedBy", k)}
            style={{ padding: "6px 10px", borderRadius: 4, fontSize: 12, fontWeight: 700, cursor: readOnly ? "default" : "pointer", border: `1px solid ${(bl.issuedBy || "GENESIS") === k ? "#231E1E" : "#ccc"}`, background: (bl.issuedBy || "GENESIS") === k ? "#231E1E" : "#fff", color: (bl.issuedBy || "GENESIS") === k ? "#fff" : "#231E1E" }}>{l}</button>
        ))}
      </div>
      {bl.issuedBy === "AGENT" && <AgentBlPanel bl={bl} set={set} setNow={setNow} readOnly={readOnly} onContainers={importFromAgentBl} />}
      {bl.portalStage && (
        <div style={{ background: bl.portalStage === "CHANGES_REQUESTED" ? "#FBEAE7" : bl.portalStage === "ISSUED" ? "#EAF5EE" : "#FFF6EC", border: `1px solid ${bl.portalStage === "CHANGES_REQUESTED" ? "#C53030" : bl.portalStage === "ISSUED" ? "#2E7D5B" : "#F09128"}`, borderRadius: 6, padding: "8px 10px", fontSize: 12, margin: "0 0 10px" }}>
          <b>Customer portal:</b> {{ DRAFT: "the agent is drafting this B/L in the portal", SUBMITTED: `submitted by ${bl.portalSubmittedBy || "the agent"}, waiting for the customer's approval`, APPROVED: `approved by the customer (${bl.customerDecisionBy || ""}) - the agent can issue it`, CHANGES_REQUESTED: `customer asked for changes (${bl.customerDecisionBy || ""}): ${bl.customerComment || ""}`, ISSUED: "issued through the portal" }[bl.portalStage] || bl.portalStage}. Anything you change here is visible to both sides.
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field label="BL Number"><input style={INPUT_STYLE} value={bl.blNumber} onChange={(e) => set("blNumber", e.target.value)} disabled={readOnly} /></Field>
        <Field label="MBL No."><input style={INPUT_STYLE} value={bl.mblNo} onChange={(e) => set("mblNo", e.target.value)} disabled={readOnly} /></Field>
      </div>
      <Field label="Shipper"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.shipperText} onChange={(e) => set("shipperText", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Consignee"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.consignee} onChange={(e) => set("consignee", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Notify Party"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.notifyParty} onChange={(e) => set("notifyParty", e.target.value)} disabled={readOnly} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field label="Forwarding Agent"><input style={INPUT_STYLE} value={bl.forwardingAgent} onChange={(e) => set("forwardingAgent", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Product / DG"><input style={INPUT_STYLE} value={bl.productDG} onChange={(e) => set("productDG", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Place of Receipt"><input style={INPUT_STYLE} value={bl.placeOfReceipt} onChange={(e) => set("placeOfReceipt", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Place of Delivery"><input style={INPUT_STYLE} value={bl.placeOfDelivery} onChange={(e) => set("placeOfDelivery", e.target.value)} disabled={readOnly} /></Field>
        <Field label="POL"><input style={INPUT_STYLE} value={bl.pol} onChange={(e) => set("pol", e.target.value)} disabled={readOnly} /></Field>
        <Field label="POD"><input style={INPUT_STYLE} value={bl.pod} onChange={(e) => set("pod", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Terms"><input style={INPUT_STYLE} value={bl.termsCode} onChange={(e) => set("termsCode", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Freight Prepaid/Collect">
          <select style={INPUT_STYLE} value={bl.freightPrepaidCollect} onChange={(e) => set("freightPrepaidCollect", e.target.value)} disabled={readOnly}>
            <option value="PREPAID">PREPAID</option><option value="COLLECT">COLLECT</option>
          </select>
        </Field>
        <Field label="Place of Issue"><input style={INPUT_STYLE} value={bl.placeOfIssue} onChange={(e) => set("placeOfIssue", e.target.value)} disabled={readOnly} /></Field>
        <Field label="Date of Issue"><input type="date" style={INPUT_STYLE} value={bl.dateOfIssue} onChange={(e) => set("dateOfIssue", e.target.value)} disabled={readOnly} /></Field>
        <Field label="B/L type">
          <select style={INPUT_STYLE} value={bl.blType || "ORIGINAL"} onChange={(e) => { set("blType", e.target.value); if (e.target.value === "ORIGINAL" && !String(bl.numberOfOriginals || "").trim()) set("numberOfOriginals", "THREE (3)"); }} disabled={readOnly}>
            <option value="ORIGINAL">Original Bill of Lading</option><option value="SURRENDER">Surrender Bill of Lading</option><option value="SEAWAY">Sea Waybill</option>
          </select>
        </Field>
        {(bl.blType || "ORIGINAL") === "ORIGINAL" ? <Field label="Number of Originals"><input style={INPUT_STYLE} value={bl.numberOfOriginals} onChange={(e) => set("numberOfOriginals", e.target.value)} disabled={readOnly} /></Field> : <Field label="Copies"><input style={{ ...INPUT_STYLE, background: "#f6f4ef" }} value="One copy - original surrendered" readOnly /></Field>}
      </div>
      <Field label="Delivery Contact Name"><input style={INPUT_STYLE} value={bl.deliveryContactName} onChange={(e) => set("deliveryContactName", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Delivery Contact Address"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.deliveryContactAddress} onChange={(e) => set("deliveryContactAddress", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Cargo Description (optional — overrides Product/DG on the document)"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.cargoDescription} onChange={(e) => set("cargoDescription", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Special Remarks"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={bl.specialRemarks} onChange={(e) => set("specialRemarks", e.target.value)} disabled={readOnly} /></Field>
      <Field label="Excess Value Declaration"><input style={INPUT_STYLE} value={bl.excessValueDeclaration} onChange={(e) => set("excessValueDeclaration", e.target.value)} disabled={readOnly} /></Field>

      {saveErr && <div style={{ background: "#FBEAE7", color: "#C53030", borderRadius: 4, padding: "6px 10px", fontSize: 12, marginBottom: 8 }}>{saveErr}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "12px 0 6px", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em" }}>Containers ({containers.length})</span>
        <span style={{ fontSize: 12, color: weighed === containers.length ? "#2E7D5B" : "#C53030", fontWeight: 700 }}>
          Net {totalNet.toLocaleString("en-US")} KGS &middot; Gross {totalGross.toLocaleString("en-US")} KGS
          {weighed !== containers.length ? ` \u00b7 ${containers.length - weighed} without weight` : ""}
        </span>
      </div>
      {!readOnly && (
        <div style={{ marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: "none" }} onChange={onImportFile} />
            <button type="button" disabled={importing} onClick={() => fileRef.current && fileRef.current.click()}
              style={{ padding: "6px 10px", border: "1px solid #2E7D5B", color: "#2E7D5B", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
              {importing ? "Importing\u2026" : "\uD83D\uDCCA Upload Excel (containers, seals, weights)"}
            </button>
            <button type="button" onClick={downloadTemplate}
              style={{ padding: "6px 10px", border: "1px solid #ccc", color: "#444", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12 }}>
              Download template
            </button>
            {containers.length > 0 && (
              <button type="button" onClick={() => { setPasteOpen((o) => !o); setPasteMsg(""); }}
                style={{ padding: "6px 10px", border: "1px solid #231E1E", color: "#231E1E", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                {pasteOpen ? "Close" : "Paste weights"}
              </button>
            )}
          </div>
          {importMsg && <div style={{ fontSize: 12, marginTop: 4, color: /failed|No container|Nothing/.test(importMsg) ? "#C53030" : "#2E7D5B" }}>{importMsg}</div>}
          <div style={{ fontSize: 11, color: "#8a8578", marginTop: 4 }}>Excel columns: Container No, Seal No, Net Weight, Gross Weight (any order, by header). Existing tanks are updated by number; new numbers are added.</div>
          {pasteOpen && (
            <div style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 8, marginTop: 6, background: "#faf9f5" }}>
              <div style={{ fontSize: 11, color: "#666", marginBottom: 4 }}>
                One container per line from the packing list: <code>SLZU2825593 18320 21920</code> (tank, net, gross) - or just <code>18320 21920</code> per line in the order shown below. Commas and "KGS" are fine.
              </div>
              <textarea rows={6} value={pasteText} onChange={(e) => setPasteText(e.target.value)} style={{ ...INPUT_STYLE, fontFamily: "monospace" }} placeholder={"SLZU2825593 18,320 21,920\nSLZU2857311 18,020 21,720"} />
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <button type="button" onClick={applyPaste} style={{ padding: "6px 12px", border: "none", background: "#231E1E", color: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>Apply</button>
                {pasteMsg && <span style={{ fontSize: 12, color: /failed|not on|Nothing/.test(pasteMsg) ? "#C53030" : "#2E7D5B" }}>{pasteMsg}</span>}
              </div>
            </div>
          )}
        </div>
      )}
      {jobTanks.length === 0 && <div style={{ fontSize: 11, color: "#999", marginBottom: 8 }}>Link a job number above to pick container numbers from the real tanks — until then this is a plain text field.</div>}
      {!readOnly && tankJobs.length > 0 && (
        <button onClick={autoFillFromJob} disabled={autoFilling} style={{ width: "100%", padding: 8, marginBottom: 8, border: "1px solid #F09128", color: "#F09128", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
          {autoFilling ? "Fetching…" : `⚙ Auto-fill tanks from ${jobNumber || "linked jobs"}`}
        </button>
      )}
      {containers.map((c) => (
        <div key={c.id} style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: 8, marginBottom: 6, background: "#faf9f5" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 6 }}>
            {jobTanks.length > 0 ? (
              <select style={INPUT_STYLE} value={c.containerNo} onChange={(e) => setContainerField(c.id, "containerNo", e.target.value)} disabled={readOnly}>
                <option value="">Select tank…</option>
                {(jobTanks.includes(c.containerNo) || !c.containerNo ? jobTanks : [c.containerNo, ...jobTanks]).map((tn) => (
                  <option key={tn} value={tn}>{tn}</option>
                ))}
              </select>
            ) : (
              <input placeholder="Container No." style={INPUT_STYLE} value={c.containerNo} onChange={(e) => setContainerField(c.id, "containerNo", e.target.value)} disabled={readOnly} />
            )}
            <input placeholder="Seal No." style={INPUT_STYLE} value={c.sealNo} onChange={(e) => setContainerField(c.id, "sealNo", e.target.value)} disabled={readOnly} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 6 }}>
            <input placeholder="Net Weight (KGS)" inputMode="decimal" style={{ ...INPUT_STYLE, borderColor: rowErr[c.id] ? "#C53030" : "#ccc" }} value={c.netWeight}
              onChange={(e) => setContainerField(c.id, "netWeight", e.target.value)} onBlur={() => normaliseWeight(c.id, "netWeight")} disabled={readOnly} />
            <input placeholder="Gross Weight (KGS)" inputMode="decimal" style={{ ...INPUT_STYLE, borderColor: rowErr[c.id] ? "#C53030" : "#ccc" }} value={c.grossWeight}
              onChange={(e) => setContainerField(c.id, "grossWeight", e.target.value)} onBlur={() => normaliseWeight(c.id, "grossWeight")} disabled={readOnly} />
            {!readOnly && <button onClick={() => removeRow(c.id)} style={{ border: "none", background: "none", color: "#C53030", cursor: "pointer" }}>✕</button>}
          </div>
          {rowErr[c.id] && <div style={{ fontSize: 11, color: "#C53030", marginTop: 4 }}>Not saved: {rowErr[c.id]}</div>}
        </div>
      ))}
      {!readOnly && (
        <button onClick={addRow} style={{ width: "100%", padding: 8, marginBottom: 10, border: "1px solid #231E1E", color: "#231E1E", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12 }}>
          + Add Container Manually
        </button>
      )}

      {jobNumber && showInvoices && <InvoicePanel quote={quote} jobNumber={jobNumber} podRebates={podRebates || {}} containerCount={containers.filter((c) => c.containerNo).length} onChange={setInvoice} />}

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        {bl.issuedBy === "AGENT" && bl.agentBlUrl && (
          <a href={bl.agentBlUrl} target="_blank" rel="noreferrer" style={{ flex: 1, padding: 10, border: "1px solid #231E1E", color: "#231E1E", background: "#fff", borderRadius: 4, fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>
            {"\uD83D\uDCC4"} Open agent's BL
          </a>
        )}
        <button onClick={async () => { await flushPending(); setPreview(true); }} style={{ flex: 1, padding: 10, border: "1px solid #231E1E", color: "#231E1E", background: "#fff", borderRadius: 4, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
          📄 Preview {isFinal ? "Final" : "Draft"} BL
        </button>
        {!isFinal && (
          <button onClick={finalize} style={{ flex: 1, padding: 10, border: "none", background: "#2E7D5B", color: "#fff", borderRadius: 4, cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
            ✓ Finalize BL
          </button>
        )}
      </div>

      {preview && (
        <ReportPreview
          title={`${isFinal ? ({ SURRENDER: "SURRENDER", SEAWAY: "SEA WAYBILL -" }[bl.blType] || "ORIGINAL") : "DRAFT"} Bill of Lading ${bl.blNumber || ""}${isFinal && (bl.blType || "ORIGINAL") === "ORIGINAL" ? " (prints every original)" : ""}`}
          fileName={`${blFileName(bl, quote)}${isFinal ? "" : " (draft)"}`}
          html={buildBillOfLadingHTML(quote, bl, containers, isFinal)}
          onClose={() => setPreview(false)}
        />
      )}
    </div>
  );
}
