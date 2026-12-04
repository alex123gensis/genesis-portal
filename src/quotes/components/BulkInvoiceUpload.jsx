// Invoicing > Bulk upload (Alex, 23 Nov): drop a month's customer invoices (PDF) at once. Each file is matched to its job
// from an optional mapping sheet (File / Invoice no / Job number / Component / Currency / Amount / Invoice date / Tanks / Remarks);
// files without a mapping row are read with the invoice extractor. Preview, fix the job where needed, Save all:
// the PDF goes to the job-invoices bucket under the job and a job_invoices row is written (same as a single upload).
import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { extractInvoice, uploadInvoiceFile, saveInvoice, fetchTankCount, expectedFor, fetchInvoicesForJob, COMPONENTS } from "../lib/invoiceApi.js";
import { quoteJobNumbers } from "../lib/quoteLogic.js";
import { INPUT, BTN, PRIMARY, TH, TD, Msg, Pill } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

const MUTED = "#8a8578";
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const invKey = (s) => String(s || "").toUpperCase().replace(/\.PDF$/, "").replace(/[_\/\s]/g, "-");   // GCT-1607_2026.pdf -> GCT-1607-2026
const HEAD = { file: ["file", "filename", "pdf"], inv: ["invoiceno", "invoice", "invoicenumber", "invno"], date: ["invoicedate", "date"], job: ["jobnumber", "job", "jobno"],
  component: ["component", "type"], currency: ["currency", "cur"], amount: ["amount", "total", "invoiceamount"], tanks: ["tanks", "tankcount", "ntanks"], remarks: ["remarks", "note", "notes"] };
const toIso = (v) => { if (!v) return ""; if (v instanceof Date) return isNaN(v) ? "" : v.toISOString().slice(0, 10); const s = String(v).trim(); let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`; m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return ""; };

function readMapping(buf) {
  const wb = XLSX.read(buf, { type: "array", cellDates: true });
  const ws = wb.Sheets[wb.SheetNames.find((n) => /map/i.test(n)) || wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  if (!aoa.length) return [];
  const cols = aoa[0].map((h) => { const n = norm(h); return Object.keys(HEAD).find((k) => HEAD[k].includes(n)) || null; });
  return aoa.slice(1).filter((r) => r.some((v) => String(v).trim())).map((r) => { const o = {}; cols.forEach((k, i) => { if (k) o[k] = r[i]; }); return o; });
}

export default function BulkInvoiceUpload({ jobs, quotes, podRebates, onSaved }) {
  const [rows, setRows] = useState([]); const [mapping, setMapping] = useState([]); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null); const [progress, setProgress] = useState("");
  const fileRef = useRef(null); const mapRef = useRef(null);
  const jobByNo = useMemo(() => new Map((jobs || []).map((j) => [String(j.job_number).toUpperCase(), j])), [jobs]);
  const quoteById = useMemo(() => Object.fromEntries((quotes || []).map((q) => [q.id, q])), [quotes]);
  const quoteForJob = (jobNo) => { const j = jobByNo.get(jobNo); if (j && j.quote_id && quoteById[j.quote_id]) return quoteById[j.quote_id]; return (quotes || []).find((q) => quoteJobNumbers(q).some((n) => n.toUpperCase() === jobNo)) || null; };

  const onMapping = async (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; try { const m = readMapping(new Uint8Array(await f.arrayBuffer())); setMapping(m); setMsg(`Mapping loaded: ${m.length} rows.`); } catch (x) { setMsg(`Could not read the mapping: ${x.message}`); } e.target.value = ""; };

  const onFiles = async (e) => {
    const files = Array.from(e.target.files || []); e.target.value = "";
    if (!files.length) return;
    setBusy(true); setMsg(null);
    const out = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i]; setProgress(`Reading ${i + 1} of ${files.length}: ${f.name}`);
      const key = invKey(f.name);
      const m = mapping.find((r) => invKey(r.file) === key || invKey(r.inv) === key);
      let row = { file: f, name: f.name, inv: "", date: "", job: "", component: "FREIGHT", currency: "USD", amount: "", tanks: "", remarks: "", source: "mapping", err: null };
      if (m) {
        row = { ...row, inv: String(m.inv || "").trim(), date: toIso(m.date), job: String(m.job || "").trim().toUpperCase(), component: COMPONENTS[String(m.component || "").toUpperCase()] ? String(m.component).toUpperCase() : "FREIGHT",
          currency: String(m.currency || "USD").toUpperCase(), amount: m.amount === "" ? "" : Number(String(m.amount).replace(/[^0-9.\-]/g, "")), tanks: m.tanks || "", remarks: m.remarks || "" };
      } else {
        try {
          const x = await extractInvoice(f, "invoice");
          row = { ...row, source: "read from PDF", inv: x.invoiceNo || "", date: toIso(x.invoiceDate), job: (x.jobNumbers && x.jobNumbers[0]) || "", component: COMPONENTS[x.component] ? x.component : "FREIGHT", currency: (x.currency || "USD").toUpperCase(), amount: x.amount ?? "", tanks: x.tankCount || "", remarks: x.customer ? `Bill to ${x.customer}` : "" };
        } catch (x) { row.err = `Could not read: ${x.message}`; row.source = "unreadable"; }
      }
      out.push(row);
    }
    setRows((prev) => [...prev, ...out]); setBusy(false); setProgress("");
  };

  const check = (r) => { if (!r.job) return "No job number"; if (!jobByNo.has(r.job)) return `Job ${r.job} is not in the app`; if (!r.inv) return "No invoice number"; if (r.amount === "" || !Number.isFinite(Number(r.amount))) return "No amount"; return null; };
  const update = (i, patch) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const ready = rows.filter((r) => !r.done && !check(r));

  const saveAll = async () => {
    setBusy(true); setMsg(null); let ok = 0, fail = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]; if (r.done || check(r)) continue;
      setProgress(`Saving ${ok + fail + 1} of ${ready.length}: ${r.inv}`);
      try {
        const quote = quoteForJob(r.job) || { id: null, sellCurrency: "USD", fxUsdAed: 3.685, fxRates: {} };
        const tankCount = await fetchTankCount(r.job, Number(r.tanks) || 0);
        const expected = quote.id ? expectedFor(quote, r.component, { tankCount, days: 0, podRebates }) : null;
        // Already recorded on the job (typed in Invoice control earlier)? Then attach the PDF to that row and fill its blanks.
        const existing = (await fetchInvoicesForJob(r.job).catch(() => [])).find((x) => x.component === r.component && String(x.invoiceNo || "").trim().toUpperCase() === String(r.inv).trim().toUpperCase());
        const fileUrl = await uploadInvoiceFile(r.job, r.file);
        const exp = expected && expected.totalUsd !== null && r.component !== "LEASE_RENT" && r.component !== "DEMURRAGE_POD" ? expected : null;
        if (existing) {
          await saveInvoice({ id: existing.id, quote, jobNumber: r.job, component: r.component, invoiceNo: existing.invoiceNo || r.inv, invoiceDate: existing.invoiceDate || r.date || null,
            currency: existing.currency || r.currency, amount: existing.amount !== "" && existing.amount !== null && existing.amount !== undefined ? existing.amount : r.amount,
            days: existing.days, periodFrom: existing.periodFrom, periodTo: existing.periodTo, fileUrl, fileName: r.name,
            remarks: [existing.remarks, "PDF attached by bulk upload"].filter(Boolean).join(" - "), tankCount: existing.tankCount || tankCount, expected: exp, lines: existing.lines });
          update(i, { done: true, attached: true, err: null }); ok++; continue;
        }
        await saveInvoice({ quote, jobNumber: r.job, component: r.component, invoiceNo: r.inv, invoiceDate: r.date || null, currency: r.currency, amount: r.amount, fileUrl, fileName: r.name, remarks: [r.remarks, "bulk upload"].filter(Boolean).join(" - "), tankCount, expected: exp });
        update(i, { done: true, err: null }); ok++;
      } catch (x) { update(i, { err: x.message || String(x) }); fail++; }
    }
    setBusy(false); setProgress(""); setMsg(`${ok} invoice${ok === 1 ? "" : "s"} saved${fail ? `, ${fail} failed (see the rows)` : ""}.`);
    if (ok && onSaved) onSaved();
  };

  const exportProblems = () => {
    const bad = rows.filter((r) => !r.done && (check(r) || r.err));
    const ws = XLSX.utils.json_to_sheet(bad.map((r) => ({ File: r.name, "Invoice no": r.inv, Date: r.date, Job: r.job, Component: r.component, Currency: r.currency, Amount: r.amount, Problem: r.err || check(r) })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Problems"); saveWorkbook(wb, `invoice_upload_problems_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div>
      <div style={{ fontSize: 12, color: MUTED, marginBottom: 8 }}>Upload a month's invoices in one go. Optional: a mapping sheet (File, Invoice no, Job number, Component, Currency, Amount, Invoice date, Tanks, Remarks) - files without a mapping row are read by the invoice reader instead. Nothing is written until you press Save all.</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <button style={BTN} disabled={busy} onClick={() => mapRef.current.click()}>{mapping.length ? `Mapping: ${mapping.length} rows (replace)` : "1. Choose mapping sheet (optional)"}</button>
        <input ref={mapRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: "none" }} onChange={onMapping} />
        <button style={PRIMARY} disabled={busy} onClick={() => fileRef.current.click()}>2. Choose invoice PDFs</button>
        <input ref={fileRef} type="file" accept=".pdf,image/*" multiple style={{ display: "none" }} onChange={onFiles} />
        {rows.length > 0 && <button style={{ ...PRIMARY, background: "#2E7D5B" }} disabled={busy || !ready.length} onClick={saveAll}>3. Save all ({ready.length} ready)</button>}
        {rows.length > 0 && <button style={BTN} disabled={busy} onClick={exportProblems}>Export problems</button>}
        {rows.length > 0 && <button style={BTN} disabled={busy} onClick={() => setRows([])}>Clear list</button>}
        {progress && <span style={{ fontSize: 12, color: MUTED }}>{progress}</span>}
      </div>
      <Msg text={msg} onClose={() => setMsg(null)} />
      {rows.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 1100 }}>
            <thead><tr>{["File", "Invoice no", "Date", "Job", "Component", "Cur", "Amount", "Tanks", "Source", "Status"].map((h) => <th key={h} style={TH}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => { const p = r.err || check(r); const job = jobByNo.get(r.job); return (
              <tr key={i} style={{ background: r.done ? "#EAF5EE" : p ? "#FBEAE7" : undefined }}>
                <td style={{ ...TD, fontSize: 12 }}>{r.name}</td>
                <td style={TD}><input style={{ ...INPUT, minWidth: 120 }} value={r.inv} disabled={r.done} onChange={(e) => update(i, { inv: e.target.value })} /></td>
                <td style={TD}><input style={{ ...INPUT, minWidth: 130 }} type="date" value={r.date} disabled={r.done} onChange={(e) => update(i, { date: e.target.value })} /></td>
                <td style={TD}><input style={{ ...INPUT, minWidth: 170, fontFamily: "monospace" }} list="bulk-jobs" value={r.job} disabled={r.done} onChange={(e) => update(i, { job: e.target.value.toUpperCase() })} />{job && <div style={{ fontSize: 11, color: MUTED }}>{(job.snapshot || {}).customer || job.customer || ""}</div>}</td>
                <td style={TD}><select style={INPUT} value={r.component} disabled={r.done} onChange={(e) => update(i, { component: e.target.value })}>{Object.keys(COMPONENTS).map((k) => <option key={k} value={k}>{k.replace(/_/g, " ").toLowerCase()}</option>)}</select></td>
                <td style={TD}><input style={{ ...INPUT, width: 64 }} value={r.currency} disabled={r.done} onChange={(e) => update(i, { currency: e.target.value.toUpperCase() })} /></td>
                <td style={TD}><input style={{ ...INPUT, width: 100, textAlign: "right" }} value={r.amount} disabled={r.done} onChange={(e) => update(i, { amount: e.target.value })} /></td>
                <td style={TD}><input style={{ ...INPUT, width: 56 }} value={r.tanks} disabled={r.done} onChange={(e) => update(i, { tanks: e.target.value })} /></td>
                <td style={{ ...TD, fontSize: 11, color: MUTED }}>{r.source}</td>
                <td style={TD}>{r.done ? <Pill text={r.attached ? "PDF ATTACHED" : "SAVED"} color="#2E7D5B" /> : p ? <span style={{ color: "#C53030", fontSize: 12 }}>{p}</span> : <Pill text="READY" color="#1f6fb2" />}</td>
              </tr>); })}</tbody>
          </table>
          <datalist id="bulk-jobs">{(jobs || []).map((j) => <option key={j.id} value={j.job_number} />)}</datalist>
        </div>
      )}
    </div>
  );
}
