import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchJobs, createJob, updateJob, nextJobNumber, importJobs, fetchSalesInvoices, snapshotOf, JOB_STATUS, INV_STATUS, fetchJobClosers, addJobCloser, removeJobCloser } from "../lib/jobsApi.js";
import { displayStatus } from "./QuoteList.jsx";
import { quoteTypeLabel, fmt, quoteJobNumbers } from "../lib/quoteLogic.js";
import JobPage from "./JobPage.jsx";
import { INPUT, BTN, PRIMARY, TH, TD, Card, Tile, Pill, Msg, Empty, Field } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Jobs (ported from the original Tank App's Operations > Jobs). List, New job from a confirmed quote (job number
// proposed from the quote number, editable while SeaKnots numbering coexists), import of SeaKnots jobs, job page.
const fmtDate = (iso) => (iso ? new Date(iso.length > 10 ? iso : iso + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-");

export default function JobsView({ quotes, podRebates, jobStats, tanks = [], user, isManager, flagOn, onToggleFlag, onOpenQuote, onOpenTank, focusJobNumber, focusTab, onFocusDone, preset = "" }) {
  const [jobs, setJobs] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [open, setOpen] = useState(null);
  const [creating, setCreating] = useState(null);   // { quote, jobNumber, tanksRequired }
  const [skJob, setSkJob] = useState(null);         // { jobNumber, quote, customer, type, pol, pod, tanksRequired } - register a SeaKnots job
  const [pickQuote, setPickQuote] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(preset || "");
  useEffect(() => { setStatus(preset || ""); setOpen(null); }, [preset]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [closers, setClosers] = useState([]); const [showClosers, setShowClosers] = useState(false); const [newCloser, setNewCloser] = useState({ email: "", name: "", kind: "OPS" });
  const load = async () => { try { const [j, inv, cl] = await Promise.all([fetchJobs(), fetchSalesInvoices().catch(() => []), fetchJobClosers().catch(() => [])]); setJobs(j); setInvoices(inv); setClosers(cl || []); } catch (e) { setMsg(e.message); } };
  const saveCloser = async () => { if (!newCloser.email.trim()) return; try { await addJobCloser(newCloser.email, newCloser.kind, newCloser.name, user && user.email); setNewCloser({ email: "", name: "", kind: "OPS" }); setClosers(await fetchJobClosers()); } catch (e) { setMsg(e.message); } };
  const dropCloser = async (c) => { if (!window.confirm(`Remove ${c.name || c.email} from the ${c.kind === "OPS" ? "operational" : "financial"} closers?`)) return; try { await removeJobCloser(c.email, c.kind); setClosers(await fetchJobClosers()); } catch (e) { setMsg(e.message); } };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!focusJobNumber || !jobs.length) return; const j = jobs.find((x) => x.job_number === String(focusJobNumber).toUpperCase()); if (j) setOpen(j.id); onFocusDone && onFocusDone(); }, [focusJobNumber, jobs]); // eslint-disable-line react-hooks/exhaustive-deps

  const quoteById = useMemo(() => Object.fromEntries(quotes.map((x) => [x.id, x])), [quotes]);
  const quoteFor = (j) => (j.quote_id && quoteById[j.quote_id]) || quotes.find((x) => quoteJobNumbers(x).some((n) => n.toUpperCase() === j.job_number)) || null;
  const jobByQuote = useMemo(() => { const m = new Map(); jobs.forEach((j) => { if (j.quote_id) m.set(j.quote_id, (m.get(j.quote_id) || 0) + 1); }); return m; }, [jobs]);
  const confirmedQuotes = useMemo(() => quotes.filter((x) => displayStatus(x) === "CONFIRMED"), [quotes]);
  const closingMatch = (j) => status === "C:OPS" ? (j.status === "COMPLETED" && !j.ops_closed_at) : status === "C:FIN" ? (j.ops_closed_at && !j.fin_closed_at) : status === "C:DONE" ? !!j.fin_closed_at : status === "C:EXC" ? !!j.fin_closed_with_exceptions : true;
  const rows = jobs.filter((j) => (!status || status.startsWith("C:") ? closingMatch(j) : j.status === status) && (!q.trim() || [j.job_number, j.customer, (j.snapshot || {}).pol, (j.snapshot || {}).pod, (j.snapshot || {}).product, (j.snapshot || {}).quoteNumber].join(" ").toUpperCase().includes(q.trim().toUpperCase())));
  const invByJob = useMemo(() => { const m = {}; invoices.forEach((i) => { (m[i.job_id] ||= []).push(i); }); return m; }, [invoices]);

  const startCreate = async (quote) => {
    setPickQuote(false); setBusy(true);
    try { const n = await nextJobNumber(quote.id); setCreating({ quote, jobNumber: n, proposed: n, tanksRequired: String((jobStats && jobStats[quote.jobNumbers?.[0]]?.tankCount) || 1) }); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const confirmCreate = async () => {
    if (!creating.jobNumber.trim()) { setMsg("Job number is required."); return; }
    setBusy(true);
    try { const jn = creating.jobNumber.trim().toUpperCase(); const j = await createJob({ quote: creating.quote, jobNumber: jn, tanksRequired: creating.tanksRequired, podRebates, source: jn === String(creating.proposed || "").toUpperCase() ? "APP" : "SEAKNOTS" }); setCreating(null); await load(); setOpen(j.id); setMsg(`Job ${j.job_number} created and linked to the quote.`); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  // a job opened in SeaKnots (number already issued there) registered here so tanks, costs and invoices can run on it
  const confirmSk = async () => {
    const jn = (skJob.jobNumber || "").trim().toUpperCase(); if (!jn) { setMsg("SeaKnots job number is required."); return; }
    setBusy(true);
    try {
      // Already in the app (e.g. loaded from SeaKnots in 087): link the chosen quote to it instead of refusing (Alex, 23 Nov)
      const existing = jobs.find((x) => String(x.job_number).toUpperCase() === jn);
      if (existing) {
        if (skJob.quote) {
          if (existing.quote_id && existing.quote_id !== skJob.quote.id && !window.confirm(`Job ${jn} is already linked to another quote. Re-link it to ${skJob.quote.quoteNumber || "this quote"}?`)) { setBusy(false); return; }
          await updateJob(existing.id, { quote_id: skJob.quote.id, customer: existing.customer || skJob.quote.customer || null, snapshot: { ...(existing.snapshot || {}), ...snapshotOf(skJob.quote, podRebates), takenAt: (existing.snapshot || {}).takenAt || new Date().toISOString() } });
          setSkJob(null); await load(); setOpen(existing.id); setMsg(`Job ${jn} already existed - linked to quote ${skJob.quote.quoteNumber || ""}.`);
        } else { setSkJob(null); setOpen(existing.id); setMsg(`Job ${jn} already exists - opened it. Use "Link a quote" on the job page to attach its quote.`); }
        return;
      }
      const j = await createJob({ quote: skJob.quote || null, jobNumber: jn, tanksRequired: skJob.tanksRequired, podRebates, source: "SEAKNOTS", customer: skJob.customer, type: skJob.type, pol: skJob.pol, pod: skJob.pod }); setSkJob(null); await load(); setOpen(j.id); setMsg(`SeaKnots job ${j.job_number} registered${skJob.quote ? " and linked to the quote" : ""}.`);
    }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const onImport = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    setBusy(true);
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" }); const ws = wb.Sheets[wb.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json(ws, { defval: "" });
      const norm = (o, keys) => { for (const k of Object.keys(o)) { const kk = k.toLowerCase().replace(/[^a-z]/g, ""); if (keys.some((x) => kk.includes(x))) return String(o[k]).trim(); } return ""; };
      const rowsIn = data.map((o) => ({ job_number: norm(o, ["jobnumber", "jobno", "job"]), quote_number: norm(o, ["quotenumber", "quoteno", "quote"]), tanks: Number(norm(o, ["tanks", "containers", "qty"])) || 1, status: norm(o, ["status"]).toUpperCase().replace(/ /g, "_"), customer: norm(o, ["customer", "client"]), notes: norm(o, ["notes", "remarks"]) })).filter((r) => r.job_number);
      if (!rowsIn.length) { setMsg("No rows with a job number found - columns needed: Job Number, Quote Number, Tanks, Status, Customer."); return; }
      const r = await importJobs(rowsIn); await load();
      setMsg(`Imported ${r.inserted} job(s); ${r.skipped} skipped (already there / blank); ${r.unlinked} without a matching quote number.`);
    } catch (e2) { setMsg(e2.message); } finally { setBusy(false); }
  };
  const downloadTemplate = () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Job Number", "Quote Number", "Tanks", "Status", "Customer", "Notes"], ["GCTJEANSA2604001", "QTJEANSA2604001", 2, "IN_PROGRESS", "ZETCO", ""]]), "Jobs"); saveWorkbook(wb, "Genesis_jobs_import_template.xlsx"); };

  const openJob = open ? jobs.find((j) => j.id === open) : null;
  if (openJob) return <JobPage key={openJob.id} job={openJob} initialTab={focusTab} quote={quoteFor(openJob)} quotes={quotes} podRebates={podRebates} tanks={tanks} onOpenTank={onOpenTank} user={user} isManager={isManager} onBack={() => setOpen(null)} onChanged={load} onOpenQuote={onOpenQuote} />;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!flagOn && <div style={{ background: "#FFF8EC", border: "1px solid #C9862A", borderRadius: 6, padding: "8px 12px", fontSize: 12, display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span><b>Preview - not yet live for the team.</b> Job numbers still come from SeaKnots; load the live jobs here first (SQL 087 / Import), then switch the module on.</span>
        {isManager && <button style={BTN} onClick={() => onToggleFlag(true)}>Switch Jobs on for everyone</button>}
      </div>}
      {flagOn && isManager && <div style={{ fontSize: 11, color: "#8a8578", textAlign: "right" }}><button style={{ ...BTN, padding: "2px 8px", fontSize: 11 }} onClick={() => onToggleFlag(false)}>Hide Jobs from the team (preview only)</button></div>}
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {Object.entries(JOB_STATUS).map(([k, [l, c]]) => <Tile key={k} label={l} value={jobs.filter((j) => j.status === k).length} color={c} onClick={() => setStatus(status === k ? "" : k)} />)}
        <Tile label="Invoices issued" value={invoices.filter((i) => i.status === "ISSUED").length} color="#231E1E" sub={`${invoices.filter((i) => i.status === "DRAFT").length} draft`} />
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search job, customer, lane, product…" style={{ ...INPUT, flex: "2 1 220px", width: "auto" }} />
        <select style={{ ...INPUT, width: 170 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{Object.entries(JOB_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}<option value="C:OPS">Awaiting operational closing</option><option value="C:FIN">Awaiting financial closing</option><option value="C:DONE">Closed (both)</option><option value="C:EXC">Closed with exceptions</option></select>
        <span style={{ flex: 1 }} />
        <button style={BTN} onClick={downloadTemplate}>Import template</button>
        <label style={{ ...BTN, display: "inline-block" }}>Import jobs (Excel)<input type="file" accept=".xlsx,.xls,.csv" style={{ display: "none" }} onChange={onImport} /></label>
        <button style={BTN} disabled={busy} onClick={() => setSkJob({ jobNumber: "", quote: null, customer: "", type: "Export", pol: "", pod: "", tanksRequired: "1" })}>+ SeaKnots job</button>
        <button style={PRIMARY} disabled={busy} onClick={() => setPickQuote(true)}>+ New job from quote</button>
        {isManager && <button style={BTN} onClick={() => setShowClosers((v) => !v)}>Who closes jobs</button>}
      </div>
      {showClosers && (
        <Card title="Job closing - who may close">
          <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Operational closing (tanks cleaned, repaired, Empty Available) and financial closing (costs booked, invoices raised). Management can always close. Changes here apply at once.</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
            {["OPS", "FIN"].map((k) => (
              <div key={k}>
                <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4 }}>{k === "OPS" ? "Operational closing" : "Financial closing"}</div>
                {closers.filter((c) => c.kind === k).map((c) => <div key={c.email} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "3px 0", borderBottom: "1px solid #f0eee8" }}><span><b>{c.name || c.email.split("@")[0]}</b> <span style={{ color: "#8a8578", fontSize: 11 }}>{c.email}</span></span><button style={{ ...BTN, padding: "1px 6px", fontSize: 11 }} onClick={() => dropCloser(c)}>Remove</button></div>)}
                {!closers.some((c) => c.kind === k) && <Empty text="Nobody yet - Management only." />}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
            <input style={{ ...INPUT, width: 260 }} placeholder="Login email" value={newCloser.email} onChange={(e) => setNewCloser({ ...newCloser, email: e.target.value })} />
            <input style={{ ...INPUT, width: 140 }} placeholder="Name" value={newCloser.name} onChange={(e) => setNewCloser({ ...newCloser, name: e.target.value })} />
            <select style={{ ...INPUT, width: 170 }} value={newCloser.kind} onChange={(e) => setNewCloser({ ...newCloser, kind: e.target.value })}><option value="OPS">Operational closing</option><option value="FIN">Financial closing</option></select>
            <button style={PRIMARY} onClick={saveCloser}>Add</button>
          </div>
        </Card>
      )}
      <div style={{ background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={TH}>Job</th><th style={TH}>Customer</th><th style={TH}>Lane / product</th><th style={TH}>Type</th><th style={TH}>Status</th><th style={{ ...TH, textAlign: "right" }}>Tanks</th><th style={{ ...TH, textAlign: "right" }}>Sell / tank</th><th style={TH}>Invoices</th><th style={TH}>Created</th></tr></thead>
          <tbody>
            {rows.map((j) => { const lq = quoteFor(j); const s = (j.snapshot && j.snapshot.takenAt) ? j.snapshot : lq ? { ...(j.snapshot || {}), ...snapshotOf(lq, podRebates) } : (j.snapshot || {}); const st = jobStats && jobStats[j.job_number]; const inv = invByJob[j.id] || []; return (
              <tr key={j.id} onClick={() => setOpen(j.id)} style={{ cursor: "pointer" }} onMouseEnter={(e) => { e.currentTarget.style.background = "#faf9f5"; }} onMouseLeave={(e) => { e.currentTarget.style.background = ""; }}>
                <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{j.job_number}{j.source !== "APP" && <div style={{ fontSize: 10, color: "#8a8578", fontFamily: "Arial" }}>{j.source === "SEAKNOTS" || j.source === "LEGACY" ? "SeaKnots" : "imported"}</div>}</td>
                <td style={TD}>{j.customer || s.customer || "-"}</td>
                <td style={TD}>{s.pol || "?"} {"→"} {s.pod || "?"}{s.product ? <div style={{ fontSize: 11, color: "#8a8578" }}>{s.product}</div> : null}</td>
                <td style={TD}>{s.type || (j.quote_id && quoteById[j.quote_id] ? quoteTypeLabel(quoteById[j.quote_id]) : "")}</td>
                <td style={TD}><Pill text={JOB_STATUS[j.status][0]} color={JOB_STATUS[j.status][1]} />{(j.ops_closed_at || j.fin_closed_at) && <div style={{ marginTop: 3, display: "flex", gap: 3, flexWrap: "wrap" }}>{j.ops_closed_at && <Pill text="OPS CLOSED" color="#2E7D5B" />}{j.fin_closed_at && <Pill text={j.fin_closed_with_exceptions ? "FIN CLOSED*" : "FIN CLOSED"} color={j.fin_closed_with_exceptions ? "#B7791F" : "#2E7D5B"} />}</div>}</td>
                <td style={{ ...TD, textAlign: "right" }}>{(() => { const n = tanks.filter((t) => String(t.manualJobNumber || "").trim().toUpperCase() === j.job_number).length; return `${Math.max(n, Number(j.tanks_allocated) || 0) || (st ? st.tankCount : 0)} / ${j.tanks_required}`; })()}<div style={{ fontSize: 10, color: "#8a8578" }}>allocated / required</div></td>
                <td style={{ ...TD, textAlign: "right" }}>{s.sellPerTankUsd ? `$${fmt(s.sellPerTankUsd)}` : "-"}</td>
                <td style={TD}>{inv.length ? inv.map((i) => <Pill key={i.id} text={`${i.invoice_number.split("-INV")[1] ? "INV" + i.invoice_number.split("-INV")[1] : i.invoice_number} ${INV_STATUS[i.status][0]}`} color={INV_STATUS[i.status][1]} />) : <span style={{ color: "#bbb" }}>none</span>}</td>
                <td style={{ ...TD, fontSize: 12 }}>{fmtDate(j.created_at)}</td>
              </tr>); })}
            {!rows.length && <tr><td style={TD} colSpan={9}><Empty text="No jobs yet - create one from a confirmed quote, or import the SeaKnots list." /></td></tr>}
          </tbody>
        </table>
      </div>

      {pickQuote && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setPickQuote(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(760px, 100%)", maxHeight: "88vh", overflowY: "auto" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 8 }}>New job - pick the confirmed quote</div>
            <PickList quotes={confirmedQuotes} jobByQuote={jobByQuote} onPick={startCreate} />
            <div style={{ textAlign: "right", marginTop: 10 }}><button style={BTN} onClick={() => setPickQuote(false)}>Cancel</button></div>
          </div>
        </div>
      )}
      {skJob && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setSkJob(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(640px, 100%)", maxHeight: "88vh", overflowY: "auto" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>Register a SeaKnots job</div>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>The job was opened in SeaKnots and carries its number. Register it here so tanks can be allocated to it, costs booked and invoices raised. Pick the quote when it is in the app - the cost sheet and sell figures come from it.</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10 }}>
              <Field label="SeaKnots job number"><input style={{ ...INPUT, fontFamily: "monospace" }} value={skJob.jobNumber} onChange={(e) => setSkJob({ ...skJob, jobNumber: e.target.value })} placeholder="GCT..." autoFocus /></Field>
              <Field label="Tanks required"><input type="number" min="1" style={INPUT} value={skJob.tanksRequired} onChange={(e) => setSkJob({ ...skJob, tanksRequired: e.target.value })} /></Field>
            </div>
            <Field label="Quote (optional)"><select style={INPUT} value={skJob.quote ? skJob.quote.id : ""} onChange={(e) => { const qq = confirmedQuotes.find((x) => x.id === e.target.value) || null; setSkJob({ ...skJob, quote: qq, customer: qq ? qq.customer || "" : skJob.customer, pol: qq ? qq.pol || "" : skJob.pol, pod: qq ? qq.pod || "" : skJob.pod }); }}><option value="">No quote in the app yet</option>{confirmedQuotes.map((x) => <option key={x.id} value={x.id}>{x.quoteNumber} - {x.customer} - {x.pol} {"\u2192"} {x.pod}{jobByQuote.get(x.id) ? " (has a job)" : ""}</option>)}</select></Field>
            {!skJob.quote && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Field label="Customer"><input style={INPUT} value={skJob.customer} onChange={(e) => setSkJob({ ...skJob, customer: e.target.value })} /></Field>
                <Field label="Type"><select style={INPUT} value={skJob.type} onChange={(e) => setSkJob({ ...skJob, type: e.target.value })}>{["Export", "Lease", "Repositioning", "Managed"].map((t) => <option key={t}>{t}</option>)}</select></Field>
                <Field label="POL / origin"><input style={INPUT} value={skJob.pol} onChange={(e) => setSkJob({ ...skJob, pol: e.target.value })} /></Field>
                <Field label="POD / destination"><input style={INPUT} value={skJob.pod} onChange={(e) => setSkJob({ ...skJob, pod: e.target.value })} /></Field>
              </div>
            )}
            <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>Without a quote the job has no cost sheet: cost booking takes extra costs only and sales invoices are typed by hand. Link the quote later from the job page.</div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}><button style={BTN} onClick={() => setSkJob(null)}>Cancel</button><button style={PRIMARY} disabled={busy} onClick={confirmSk}>Register job</button></div>
          </div>
        </div>
      )}
      {creating && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setCreating(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(520px, 100%)" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>Create job</div>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>{creating.quote.quoteNumber} · {creating.quote.customer} · {creating.quote.pol} {"→"} {creating.quote.pod} · {creating.quote.product}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10 }}>
              <Field label="Job number" hint="proposed from the quote number - overwrite with the SeaKnots number if the job was opened there (it is then marked SeaKnots)"><input style={{ ...INPUT, fontFamily: "monospace" }} value={creating.jobNumber} onChange={(e) => setCreating({ ...creating, jobNumber: e.target.value })} /></Field>
              <Field label="Tanks required"><input type="number" min="1" style={INPUT} value={creating.tanksRequired} onChange={(e) => setCreating({ ...creating, tanksRequired: e.target.value })} /></Field>
            </div>
            <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>The quote's customer, lane, product, sell and cost per tank are frozen on the job as a snapshot. The job is linked to the quote so allocation, BL and invoice control work as today.</div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}><button style={BTN} onClick={() => setCreating(null)}>Back</button><button style={PRIMARY} disabled={busy} onClick={confirmCreate}>Create job</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
function PickList({ quotes, jobByQuote, onPick }) {
  const [s, setS] = useState("");
  const list = quotes.filter((x) => !s.trim() || [x.quoteNumber, x.customer, x.pol, x.pod, x.product].join(" ").toUpperCase().includes(s.trim().toUpperCase()));
  return (
    <>
      <input value={s} onChange={(e) => setS(e.target.value)} placeholder="Search quote number, customer, lane…" style={{ ...INPUT, marginBottom: 8 }} autoFocus />
      <div style={{ display: "grid", gap: 6 }}>
        {list.slice(0, 60).map((x) => { const n = jobByQuote.get(x.id) || 0; return (
          <div key={x.id} onClick={() => onPick(x)} style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: "8px 10px", cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 8 }}>
            <div><b style={{ fontFamily: "monospace" }}>{x.quoteNumber || "(unnumbered)"}</b> · {x.customer}<div style={{ fontSize: 11, color: "#8a8578" }}>{x.pol} {"→"} {x.pod} · {x.product} · {quoteTypeLabel(x)}{(x.jobNumbers || []).length ? ` · linked jobs: ${x.jobNumbers.join(", ")}` : ""}</div></div>
            {n > 0 && <Pill text={`${n} job${n === 1 ? "" : "s"}`} color="#8a8578" />}
          </div>); })}
        {!list.length && <Empty text="No confirmed quote matches." />}
      </div>
    </>
  );
}
