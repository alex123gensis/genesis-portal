import { useEffect, useMemo, useState } from "react";
import { jobClosingCheck, closeJob, reopenJob, fetchJobFacts, updateJob, deleteJob, fetchBookings, saveBooking, deleteBooking, quoteCostLines, fetchSalesInvoices, saveSalesInvoice, deleteSalesInvoice, issueSalesInvoice, cancelSalesInvoice, nextInvoiceNumber, buildSalesInvoiceHTML, lineAmount, snapshotOf, matchVendorLines, JOB_STATUS, INV_STATUS, PAY_STATUS } from "../lib/jobsApi.js";
import { COMPONENTS, componentsFor, extractInvoice, uploadInvoiceFile } from "../lib/invoiceApi.js";
import { fmt } from "../lib/quoteLogic.js";
import ReportPreview from "./ReportPreview.jsx";
import { BLEditor } from "./BillOfLading.jsx";
import InvoicePanel from "./InvoicePanel.jsx";
import { isExportLike } from "../lib/quoteLogic.js";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Card, Tile, Pill, Msg, Empty, Field } from "../../hr/components/ui.jsx";

// One job: snapshot + status, the tanks allocated in Inventory with their live dates, cost booking (actual vs quoted),
// Genesis sales invoices (draft -> issue -> print; issued invoices land in the invoice control).
const TABS = [["timeline", "Tanks (from Inventory)"], ["bl", "Bill of Lading"], ["costs", "Cost booking"], ["invoices", "Invoices"]];
const fmtDate = (iso) => (iso ? new Date(String(iso).length > 10 ? iso : iso + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const todayIso = () => new Date().toISOString().slice(0, 10);
const money = (n, cur = "USD") => `${cur === "USD" ? "$" : cur + " "}${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

// Review of a vendor invoice read by Claude: each printed line with the cost-sheet line it was matched to (editable), the
// amount, and a tick to book it. Unmatched lines can be booked as extra costs or left out.
function VendorInvoiceReview({ rev, lines, tankCount, busy, onClose, onConfirm }) {
  const [inv, setInv] = useState(rev.inv);
  const [rows, setRows] = useState(rev.rows);
  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const booked = rows.filter((r) => r.book);
  const sum = booked.reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const quotedOf = (id) => { const l = lines.find((x) => x.id === id); return l ? (l.basis === "TANK" ? l.amount * tankCount : l.amount) : null; };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div style={{ background: "#fff", borderRadius: 12, width: "min(960px, 100%)", maxHeight: "92vh", overflow: "auto", padding: 18, boxShadow: "0 12px 40px rgba(0,0,0,.25)" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <div><div style={{ fontWeight: 800, fontSize: 16 }}>Vendor invoice - check before booking</div><div style={{ fontSize: 12, color: "#666" }}>{rev.file.name}{inv.billedTo ? ` - billed to ${inv.billedTo}` : ""}{inv.containers && inv.containers.length ? ` - tanks ${inv.containers.join(", ")}` : ""}</div></div>
          <button style={BTN} onClick={onClose}>Close</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginBottom: 10 }}>
          <Field label="Vendor"><input style={INPUT} value={inv.vendor || ""} onChange={(e) => setInv({ ...inv, vendor: e.target.value })} /></Field>
          <Field label="Invoice no."><input style={INPUT} value={inv.invoiceNo || ""} onChange={(e) => setInv({ ...inv, invoiceNo: e.target.value })} /></Field>
          <Field label="Invoice date"><input type="date" style={INPUT} value={inv.invoiceDate || ""} onChange={(e) => setInv({ ...inv, invoiceDate: e.target.value })} /></Field>
          <Field label="Currency"><select style={INPUT} value={inv.currency || "USD"} onChange={(e) => setInv({ ...inv, currency: e.target.value })}>{["USD", "AED", "OMR", "EUR", "INR", "CNY"].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Invoice total"><input type="number" style={INPUT} value={inv.amount ?? ""} onChange={(e) => setInv({ ...inv, amount: e.target.value === "" ? 0 : Number(e.target.value) })} /></Field>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Book</th><th style={TH}>Line on the invoice</th><th style={{ ...TH, textAlign: "right" }}>Amount</th><th style={TH}>Cost-sheet line</th><th style={{ ...TH, textAlign: "right" }}>Quoted (job)</th><th style={TH}>Match</th></tr></thead>
            <tbody>
              {rows.map((r, i) => { const q = r.lineId ? quotedOf(r.lineId) : null; const over = q !== null && Number(r.amount) > q * 1.01; return (
                <tr key={i} style={{ background: r.lineId ? undefined : "#FFF8EC" }}>
                  <td style={TD}><input type="checkbox" checked={!!r.book} onChange={(e) => set(i, { book: e.target.checked })} /></td>
                  <td style={TD}><input style={{ ...INPUT, fontSize: 12, minWidth: 180 }} value={r.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                  <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, fontSize: 12, width: 110, textAlign: "right", color: over ? "#C53030" : undefined }} value={r.amount ?? ""} onChange={(e) => set(i, { amount: e.target.value === "" ? "" : Number(e.target.value) })} /></td>
                  <td style={TD}><select style={{ ...INPUT, fontSize: 12, minWidth: 200 }} value={r.lineId || ""} onChange={(e) => set(i, { lineId: e.target.value || null, confidence: e.target.value ? "manual" : "none", book: true })}><option value="">Extra cost (not on the sheet)</option>{lines.map((l) => <option key={l.id} value={l.id}>{l.sectionTitle} - {l.label}{l.vendor ? ` (${l.vendor})` : ""}</option>)}</select></td>
                  <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums", color: over ? "#C53030" : undefined }}>{q !== null ? fmt(q) : "-"}</td>
                  <td style={TD}><Pill text={r.confidence === "high" ? "matched" : r.confidence === "low" ? "likely" : r.confidence === "manual" ? "chosen" : "no match"} color={r.confidence === "high" ? "#2E7D5B" : r.confidence === "low" ? "#B7791F" : r.confidence === "manual" ? "#1f6fb2" : "#8a8578"} /></td>
                </tr>); })}
              {!rows.length && <tr><td style={TD} colSpan={6}><Empty text="No charge lines could be read from this file. Add the amounts by hand in the table behind." /></td></tr>}
            </tbody>
            <tfoot><tr><td style={{ ...TD, fontWeight: 800 }} colSpan={2}>To book ({booked.length})</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{fmt(sum)}</td><td style={{ ...TD, fontSize: 11, color: inv.amount && Math.abs(sum - Number(inv.amount)) > 0.5 ? "#B7791F" : "#8a8578" }} colSpan={3}>{inv.amount ? (Math.abs(sum - Number(inv.amount)) > 0.5 ? `invoice total is ${fmt(inv.amount)} ${inv.currency || ""} - lines differ by ${fmt(sum - Number(inv.amount))} (VAT ${fmt(inv.vatAmount || 0)})` : "lines add up to the invoice total") : ""}</td></tr></tfoot>
          </table>
        </div>
        <div style={{ fontSize: 11, color: "#8a8578", margin: "8px 0" }}>Booking writes the actual amount, vendor, invoice number and date on each ticked line and keeps the file on the job. Lines already booked are overwritten.</div>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button style={BTN} onClick={onClose}>Cancel</button><button style={PRIMARY} disabled={busy || !booked.length} onClick={() => onConfirm(rows, inv)}>{busy ? "Booking..." : `Book ${booked.length} line${booked.length === 1 ? "" : "s"}`}</button></div>
      </div>
    </div>
  );
}

export default function JobPage({ job, quote, quotes = [], podRebates, tanks = [], user, isManager, initialTab, onBack, onChanged, onOpenQuote, onOpenTank }) {
  const [linking, setLinking] = useState(false);
  const [linkQ, setLinkQ] = useState("");
  const [tab, setTab] = useState(initialTab || "timeline");
  const [facts, setFacts] = useState({ tanks: [], movements: [] });
  const [bookings, setBookings] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [editInv, setEditInv] = useState(null);
  const [preview, setPreview] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [vendorRev, setVendorRev] = useState(null);   // { file, inv, rows } while the vendor-invoice review is open
  const [closing, setClosing] = useState(null);       // job_closing_check() result (Inventory 119)
  const [closeNote, setCloseNote] = useState("");
  // SeaKnots jobs carry no money in the snapshot: use the live quote figures (same helper the create flow uses)
  const s = useMemo(() => (job.snapshot && job.snapshot.takenAt) ? job.snapshot : quote ? { ...(job.snapshot || {}), ...snapshotOf(quote, podRebates) } : (job.snapshot || {}), [job, quote, podRebates]);
  const actor = user && user.email;
  const load = async () => { try { const [f, b, i, c] = await Promise.all([fetchJobFacts(job.job_number), fetchBookings(job.id), fetchSalesInvoices(job.id), jobClosingCheck(job.job_number).catch(() => null)]); setFacts(f); setBookings(b); setInvoices(i); setClosing(c); } catch (e) { setMsg(e.message); } };
  useEffect(() => { load(); }, [job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (quote && !job.quote_id) updateJob(job.id, { quote_id: quote.id }).then(() => onChanged && onChanged()).catch(() => {}); }, [quote && quote.id, job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const linkQuote = async (q2) => { try { await updateJob(job.id, { quote_id: q2.id, customer: job.customer || q2.customer || null }); setLinking(false); setMsg(`Linked to quote ${q2.quoteNumber || ""}.`); onChanged && onChanged(); } catch (e) { setMsg(e.message); } };

  // the tanks allocated to this job in Inventory (same app, live list) - the bridge rows fill in for a job the list does not know
  const invTanks = useMemo(() => tanks.filter((t) => String(t.manualJobNumber || "").trim().toUpperCase() === job.job_number.toUpperCase()), [tanks, job.job_number]);
  const tankNumbers = useMemo(() => { const set = new Set(invTanks.map((t) => t.tankNumber)); facts.tanks.forEach((t) => set.add(t.tank_number)); facts.movements.forEach((m) => set.add(m.tankNumber)); return [...set]; }, [invTanks, facts]);
  const actualOf = (tn) => { const t = facts.tanks.find((x) => x.tank_number === tn) || {}; const m = facts.movements.find((x) => x.tankNumber === tn) || {}; return { status: t.status, depotOut: m.depotOut || t.depot_out_date, arrival: t.vessel_arrival, emptyIn: m.emptyIn }; };
  const lines = useMemo(() => (quote ? quoteCostLines(quote) : []), [quote]);
  const bookingFor = (id) => bookings.find((b) => b.cost_item_id === id);
  const tankCount = tankNumbers.length || job.tanks_required || 1;
  const quotedTotal = lines.reduce((a, l) => a + (l.basis === "TANK" ? l.amount * tankCount : l.amount), 0);
  const actualTotal = bookings.reduce((a, b) => a + (Number(b.actual_amount) || 0), 0);
  const sellTotal = (Number(s.sellPerTankUsd) || 0) * tankCount;
  const issued = invoices.filter((i) => i.status === "ISSUED");
  const invoicedTotal = issued.reduce((a, i) => a + (Number(i.total) || 0), 0);

  const doClose = async (kind, force = false) => {
    const label = kind === "OPS" ? "operational" : "financial";
    if (!window.confirm(`${force ? "Close with exceptions" : "Close"} job ${job.job_number} - ${label} closing?${kind === "OPS" ? "\nNo tank can be allocated to this job afterwards." : "\nCost bookings and invoices on this job are frozen afterwards."}`)) return;
    setBusy(true);
    try { const c = await closeJob(job.job_number, kind, closeNote, force); setClosing(c); setCloseNote(""); setMsg(`${label[0].toUpperCase()}${label.slice(1)} closing done.`); window.dispatchEvent(new CustomEvent("genesis:tanks-changed")); onChanged && onChanged(); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const doReopen = async (kind) => {
    const why = window.prompt(`Why is the ${kind === "OPS" ? "operational" : "financial"} closing of ${job.job_number} reopened?`); if (!why) return;
    setBusy(true);
    try { const c = await reopenJob(job.job_number, kind, why); setClosing(c); setMsg("Reopened."); onChanged && onChanged(); } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const setStatus = async (st) => { try { await updateJob(job.id, { status: st }); onChanged(); } catch (e) { setMsg(e.message); } };
  const remove = async () => {
    const waiting = invTanks.filter((t) => t.status === "MT ALLOCATED" || (t.status === "ON LEASE" && !t.leaseDepotOutDate) || (t.status === "MT REPO" && !t.repoDepotOutDate)).length;
    const out = invTanks.length - waiting;
    if (out > 0) { setMsg(`Job ${job.job_number} has ${out} tank${out === 1 ? "" : "s"} already out. Bring them back (Empty In) or move them to another job before deleting.`); return; }
    if (!window.confirm(`Delete job ${job.job_number}?${waiting ? `\n\n${waiting} allocated tank${waiting === 1 ? "" : "s"} go${waiting === 1 ? "es" : ""} back to Empty Available, ready for the next job.` : ""}\nCost bookings and draft invoices go with it; the quote link is kept.`)) return;
    try { await deleteJob(job.id); window.dispatchEvent(new CustomEvent("genesis:tanks-changed")); onBack(); onChanged(); } catch (e) { setMsg(e.message); }
  };

  const saveBk = async (line, patch) => {
    const ex = bookingFor(line.id) || { job_id: job.id, cost_item_id: line.id, section: line.section, label: line.label, quoted_amount: line.amount, quoted_currency: line.currency, per_tank: line.basis === "TANK", vendor: line.vendor, actual_currency: line.currency };
    try { await saveBooking({ ...ex, ...patch }, actor); setBookings(await fetchBookings(job.id)); } catch (e) { setMsg(e.message); }
  };
  const addExtraCost = async () => { const label = window.prompt("Description of the extra cost (not on the cost sheet):"); if (!label) return; try { await saveBooking({ job_id: job.id, cost_item_id: null, section: "extra", label, per_tank: false, actual_currency: "USD" }, actor); setBookings(await fetchBookings(job.id)); } catch (e) { setMsg(e.message); } };
  // vendor invoice upload: Claude reads the file, the lines are matched to the cost sheet, the operator confirms
  const onVendorFile = async (file) => {
    if (!file) return;
    setBusy(true); setMsg("Reading the vendor invoice...");
    try {
      const inv = await extractInvoice(file, "vendor");
      const exLines = inv.lines && inv.lines.length ? inv.lines : inv.amount ? [{ description: `Invoice ${inv.invoiceNo || ""} total`.trim(), amount: inv.amount }] : [];
      const rows = matchVendorLines(exLines, lines, bookings, tankCount, inv.vendor).map((r) => ({ ...r, book: r.lineId ? true : false }));
      setVendorRev({ file, inv, rows });
      setMsg(inv.jobNumbers && inv.jobNumbers.length && !inv.jobNumbers.some((n) => job.job_number.toUpperCase().includes(n) || n.includes(job.job_number.toUpperCase())) ? `Note: the invoice quotes ${inv.jobNumbers.join(", ")}, not ${job.job_number}. Check before confirming.` : "");
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const confirmVendor = async (rows, inv) => {
    setBusy(true);
    try {
      const fileUrl = await uploadInvoiceFile(job.job_number, vendorRev.file, "vendor");
      const common = { vendor: inv.vendor || null, vendor_invoice_ref: inv.invoiceNo || null, invoice_date: inv.invoiceDate || null, actual_currency: inv.currency || "USD", file_url: fileUrl, file_name: vendorRev.file.name };
      let n = 0;
      for (const r of rows) {
        if (!r.book) continue;
        if (r.lineId) {
          const l = lines.find((x) => x.id === r.lineId); if (!l) continue;
          const ex = bookingFor(l.id) || { job_id: job.id, cost_item_id: l.id, section: l.section, label: l.label, quoted_amount: l.amount, quoted_currency: l.currency, per_tank: l.basis === "TANK" };
          await saveBooking({ ...ex, ...common, actual_amount: Number(r.amount) || 0 }, actor);
        } else {
          await saveBooking({ job_id: job.id, cost_item_id: null, section: "extra", label: r.description, per_tank: false, ...common, actual_amount: Number(r.amount) || 0 }, actor);
        }
        n++;
      }
      setBookings(await fetchBookings(job.id)); setVendorRev(null);
      setMsg(`${n} cost line${n === 1 ? "" : "s"} updated from ${inv.vendor || "the vendor"} invoice ${inv.invoiceNo || ""}.`);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const delBk = async (b) => { if (!window.confirm("Remove this booking?")) return; try { await deleteBooking(b.id); setBookings(await fetchBookings(job.id)); } catch (e) { setMsg(e.message); } };

  const newInvoice = async (component = "FREIGHT") => {
    setBusy(true);
    try {
      const n = await nextInvoiceNumber(job.id);
      const comp = quote ? componentsFor(quote, podRebates).find((c) => c.key === component) : null;
      const perTank = comp && comp.rateUsd ? comp.rateUsd : (component === "FREIGHT" ? Number(s.customerSellUsd) || 0 : 0);
      const l = perTank ? [{ description: `${component === "FREIGHT" ? "Freight" : COMPONENTS[component]?.label || component} - ${s.pol || ""} to ${s.pod || ""}${s.product ? ` - ${s.product}` : ""} (${tankCount} x ISO tank)`, qty: tankCount, rate: perTank, amount: perTank * tankCount }] : [];
      setEditInv({ job_id: job.id, invoice_number: n, invoice_date: todayIso(), due_date: "", billing_party: s.customer || job.customer || "", billing_address: "", billing_trn: "", component, currency: "USD", lines: l, vat_pct: 0, remarks: "", payment_terms: s.terms ? "" : "", status: "DRAFT" });
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const saveInv = async (close) => {
    if (!editInv.invoice_number.trim()) { setMsg("Invoice number is required."); return; }
    setBusy(true);
    try { const saved = await saveSalesInvoice({ ...editInv, lines: editInv.lines.map((l) => ({ ...l, amount: lineAmount(l) })) }); setInvoices(await fetchSalesInvoices(job.id)); if (close) setEditInv(null); else setEditInv({ ...editInv, id: saved.id }); setMsg("Invoice saved."); return saved; }
    catch (e) { setMsg(/sales_invoices_number_uidx|duplicate/i.test(e.message) ? "That invoice number is already used." : e.message); } finally { setBusy(false); }
  };
  const issue = async (inv) => {
    if (!window.confirm(`Issue ${inv.invoice_number} for ${money(inv.total || inv.subtotal, inv.currency)}? It is then locked and recorded in the invoice control.`)) return;
    setBusy(true);
    try { await issueSalesInvoice(inv, job, quote, podRebates, tankCount); setInvoices(await fetchSalesInvoices(job.id)); setMsg(`${inv.invoice_number} issued.`); onChanged(); } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const cancel = async (inv) => { if (!window.confirm(`Cancel ${inv.invoice_number}? (It stays on record as cancelled; the invoice-control row is kept for the audit trail - remove it on the BL if needed.)`)) return; try { await cancelSalesInvoice(inv); setInvoices(await fetchSalesInvoices(job.id)); } catch (e) { setMsg(e.message); } };
  const delInv = async (inv) => { if (!window.confirm(`Delete draft ${inv.invoice_number}?`)) return; try { await deleteSalesInvoice(inv.id); setInvoices(await fetchSalesInvoices(job.id)); } catch (e) { setMsg(e.message); } };
  const print = (inv) => setPreview({ title: inv.invoice_number, html: buildSalesInvoiceHTML(inv, job, tankNumbers) });

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <button style={{ ...BTN, padding: "3px 9px", marginBottom: 6 }} onClick={onBack}>{"←"} All jobs</button>
          <div style={{ fontSize: 24, fontWeight: 800, fontFamily: "monospace", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>{job.job_number} <Pill text={JOB_STATUS[job.status][0]} color={JOB_STATUS[job.status][1]} /></div>
          <div style={{ fontSize: 13, color: "#444", marginTop: 3 }}><b>{job.customer || s.customer}</b> · {s.pol || "?"} {"→"} {s.pod || "?"} · {s.product || ""} · {s.type || ""}{s.quoteNumber ? <> · quote <a href="#" onClick={(e) => { e.preventDefault(); quote && onOpenQuote && onOpenQuote(quote.id); }} style={{ color: "#1f6fb2" }}>{s.quoteNumber}</a></> : null}{!quote && <span style={{ color: "#C53030" }}> · quote not found in the app</span>}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select style={{ ...INPUT, width: 190 }} value={job.status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(JOB_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          {isManager && <button style={DANGER} onClick={remove}>Delete job</button>}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Tile label="Tanks" value={`${tankNumbers.length} / ${job.tanks_required}`} color="#231E1E" sub="allocated / required" />
        <Tile label="Quoted sell" value={money(sellTotal)} color="#2E7D5B" sub={`${money(s.sellPerTankUsd)} per tank`} />
        <Tile label="Quoted cost" value={money(quotedTotal)} color="#8a8578" sub={`${money(s.costPerTankUsd)} per tank`} />
        <Tile label="Actual cost booked" value={money(actualTotal)} color={actualTotal > quotedTotal ? "#C53030" : "#1f6fb2"} sub={`${bookings.filter((b) => b.actual_amount).length} of ${lines.length} lines`} />
        <Tile label="Margin (actual)" sub={`quoted ${money(sellTotal - quotedTotal)}`} value={money(sellTotal - (actualTotal || quotedTotal))} color={sellTotal - (actualTotal || quotedTotal) < 0 ? "#C53030" : "#2E7D5B"} />
        <Tile label="Invoiced" value={money(invoicedTotal)} color="#F09128" sub={`${issued.length} issued, ${invoices.length - issued.length} draft / cancelled`} />
      </div>
      {closing && !closing.error && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 10 }}>
          <div style={{ background: closing.ops_closed_at ? "#EEF7F1" : "#fff", border: `1px solid ${closing.ops_closed_at ? "#2E7D5B" : "#e0ddd3"}`, borderRadius: 8, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <b>Operational closing</b>
              <Pill text={closing.ops_closed_at ? "CLOSED" : closing.ops_ok ? "READY TO CLOSE" : "OPEN"} color={closing.ops_closed_at ? "#2E7D5B" : closing.ops_ok ? "#B7791F" : "#8a8578"} />
            </div>
            <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>Tanks cleaned, repaired and back as Empty Available, ready for the next loading. Done by the operations closers (Hasna, Renjith, Nixon).</div>
            {closing.ops_closed_at ? <div style={{ fontSize: 12, marginTop: 6 }}>Closed by <b>{(closing.ops_closed_by || "?").split("@")[0]}</b> on {fmtDate(closing.ops_closed_at)}{closing.ops_close_note ? <div style={{ color: "#666" }}>{closing.ops_close_note}</div> : null}</div>
              : closing.tanks_not_ready && closing.tanks_not_ready.length ? <div style={{ fontSize: 12, marginTop: 6, color: "#C53030" }}>Not ready: {closing.tanks_not_ready.map((t) => `${t.tank} (${t.status})`).join(", ")}</div>
              : <div style={{ fontSize: 12, marginTop: 6, color: "#2E7D5B" }}>{closing.tanks_on_job ? `All ${closing.tanks_on_job} tank${closing.tanks_on_job === 1 ? "" : "s"} back and ready.` : "No tank carries this job number any more - check the tanks moved on before closing."}</div>}
            {closing.can_close_ops && (
              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                {!closing.ops_closed_at && <><input style={{ ...INPUT, flex: 1, minWidth: 160 }} placeholder="Note (optional)" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} /><button style={{ ...PRIMARY, opacity: closing.ops_ok ? 1 : 0.5 }} disabled={busy || !closing.ops_ok} onClick={() => doClose("OPS")}>Close operationally</button></>}
                {closing.ops_closed_at && !closing.fin_closed_at && <button style={BTN} disabled={busy} onClick={() => doReopen("OPS")}>Reopen</button>}
              </div>
            )}
          </div>
          <div style={{ background: closing.fin_closed_at ? "#EEF7F1" : "#fff", border: `1px solid ${closing.fin_closed_at ? "#2E7D5B" : "#e0ddd3"}`, borderRadius: 8, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <b>Financial closing</b>
              <Pill text={closing.fin_closed_at ? (closing.fin_closed_with_exceptions ? "CLOSED WITH EXCEPTIONS" : "CLOSED") : closing.fin_ok ? "READY TO CLOSE" : "OPEN"} color={closing.fin_closed_at ? (closing.fin_closed_with_exceptions ? "#B7791F" : "#2E7D5B") : closing.fin_ok ? "#B7791F" : "#8a8578"} />
            </div>
            <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>All costs booked and invoices raised. Done by Accounts (Sidharth) after the operational closing; costs and invoices are frozen afterwards.</div>
            {closing.fin_closed_at ? <div style={{ fontSize: 12, marginTop: 6 }}>Closed by <b>{(closing.fin_closed_by || "?").split("@")[0]}</b> on {fmtDate(closing.fin_closed_at)}{closing.fin_close_note ? <div style={{ color: "#666" }}>{closing.fin_close_note}</div> : null}</div>
              : <div style={{ fontSize: 12, marginTop: 6, display: "grid", gap: 2 }}>
                  <span style={{ color: closing.ops_closed_at ? "#2E7D5B" : "#C53030" }}>{closing.ops_closed_at ? "\u2713" : "\u2717"} operational closing</span>
                  <span style={{ color: !closing.has_quote ? "#B7791F" : closing.cost_lines_unbooked.length ? "#C53030" : "#2E7D5B" }}>{!closing.has_quote ? "\u2013 no cost sheet (SeaKnots job) - book extra costs as needed" : closing.cost_lines_unbooked.length ? `\u2717 ${closing.cost_lines_unbooked.length} cost line${closing.cost_lines_unbooked.length === 1 ? "" : "s"} without an actual: ${closing.cost_lines_unbooked.slice(0, 4).map((l) => l.label).join(", ")}${closing.cost_lines_unbooked.length > 4 ? "\u2026" : ""}` : "\u2713 every cost line booked"}</span>
                  <span style={{ color: ["FULL", "WAIVED"].includes(closing.invoice_status) ? "#2E7D5B" : "#C53030" }}>{["FULL", "WAIVED"].includes(closing.invoice_status) ? "\u2713" : "\u2717"} invoice control: {closing.invoice_status}{closing.invoice_summary ? ` - ${closing.invoice_summary}` : ""}</span>
                </div>}
            {closing.can_close_fin && (
              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                {!closing.fin_closed_at && <><input style={{ ...INPUT, flex: 1, minWidth: 160 }} placeholder={closing.fin_ok ? "Note (optional)" : "Note - required to close with exceptions"} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
                  {closing.fin_ok ? <button style={PRIMARY} disabled={busy || !closing.ops_closed_at} onClick={() => doClose("FIN")}>Close financially</button>
                    : <button style={{ ...BTN, color: "#B7791F", borderColor: "#B7791F" }} disabled={busy || !closing.ops_closed_at || !closeNote.trim()} onClick={() => doClose("FIN", true)}>Close with exceptions</button>}</>}
                {closing.fin_closed_at && <button style={BTN} disabled={busy} onClick={() => doReopen("FIN")}>Reopen</button>}
              </div>
            )}
          </div>
        </div>
      )}
      <div style={{ display: "flex", borderBottom: "2px solid #e0ddd3" }}>
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} style={{ padding: "8px 14px", border: "none", borderBottom: tab === k ? "3px solid #F09128" : "3px solid transparent", background: "transparent", fontWeight: tab === k ? 800 : 600, fontSize: 13, cursor: "pointer", color: "#231E1E", marginBottom: -2 }}>{l}</button>)}
      </div>

      {tab === "timeline" && (
        <Card title={`Tanks allocated to ${job.job_number}`} right={<span style={{ fontSize: 11, color: "#8a8578" }}>live from Inventory - dates are entered there, not here</span>}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Tank</th><th style={TH}>Status</th><th style={TH}>Depot / operator</th><th style={TH}>Depot out</th><th style={TH}>Port gate-in</th><th style={TH}>Sailed</th><th style={TH}>ETA POD</th><th style={TH}>Arrived</th><th style={TH}>Empty in</th><th style={TH}>Last change</th></tr></thead>
              <tbody>
                {tankNumbers.map((tn) => { const t = invTanks.find((x) => x.tankNumber === tn); const a = actualOf(tn); const lease = t && t.status === "ON LEASE"; return (
                  <tr key={tn} onClick={() => t && onOpenTank && onOpenTank(t)} style={{ cursor: t && onOpenTank ? "pointer" : "default" }}>
                    <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{tn}</td>
                    <td style={TD}><Pill text={(t && t.status) || a.status || "?"} color={lease ? "#6B46C1" : "#231E1E"} /></td>
                    <td style={{ ...TD, fontSize: 12 }}>{t ? [t.depot, t.depotOperator].filter(Boolean).join(" / ") : ""}</td>
                    <td style={TD}>{fmtDate(t ? (lease ? t.leaseDepotOutDate : t.depotOutLifecycleDate) || a.depotOut : a.depotOut)}</td>
                    <td style={TD}>{fmtDate(t && t.fclGateInExport)}</td>
                    <td style={TD}>{fmtDate(t && (t.vesselSailingDate || t.atdPol))}</td>
                    <td style={TD}>{fmtDate(t && (t.etaPod || t.plannedVesselETA))}</td>
                    <td style={TD}>{fmtDate(t ? (t.vesselArrival || t.ataPod) : a.arrival)}</td>
                    <td style={TD}>{fmtDate(t ? (lease ? t.leaseDepotInDate : t.emptyInDepotDate) || a.emptyIn : a.emptyIn)}</td>
                    <td style={{ ...TD, fontSize: 12, color: "#8a8578" }}>{fmtDate(t && t.lastStatusChangeDate)}</td>
                  </tr>); })}
                {!tankNumbers.length && <tr><td style={TD} colSpan={10}><Empty text={`No tanks allocated to ${job.job_number} yet - allocate them in Inventory (Empty Available > Allocate, or Allocate Tanks to a Job) using this job number.`} /></td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>{tankNumbers.length} of {job.tanks_required} required tank{job.tanks_required === 1 ? "" : "s"} allocated{tankNumbers.length > job.tanks_required ? " - more than required, check the job" : ""}. Click a tank to open it in Inventory.</div>
        </Card>
      )}

      {tab === "bl" && (
        quote ? (isExportLike(quote)
          ? <div><div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Bill of Lading for this job - built here or the agent's uploaded. <b>Finalize BL</b> checks that the job's invoice exists (Invoices tab) before it locks the BL.</div><BLEditor key={`${quote.id}:${job.job_number}`} quote={quote} jobNumber={job.job_number} podRebates={podRebates} showInvoices={false} onNeedInvoice={() => setTab("invoices")} /></div>
          : <Card title="Bill of Lading"><Empty text={`A ${String(s.type || "lease").toLowerCase()} job has no Bill of Lading. Invoices are under the Invoices tab.`} /></Card>)
        : <Card title="Bill of Lading"><Empty text="This job is not linked to a quote in the app, so there is no BL for it. Link the quote from the header first." /></Card>
      )}

      {tab === "costs" && (
        <Card title="Cost booking - actual vendor costs against the cost sheet" right={<div style={{ display: "flex", gap: 6 }}><label style={{ ...PRIMARY, cursor: busy ? "wait" : "pointer", opacity: busy ? 0.6 : 1 }}>{busy ? "Reading..." : "Upload vendor invoice"}<input type="file" accept="application/pdf,image/*" style={{ display: "none" }} disabled={busy} onChange={(e) => { onVendorFile(e.target.files && e.target.files[0]); e.target.value = ""; }} /></label><button style={BTN} onClick={addExtraCost}>+ Extra cost</button></div>}>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Upload a supplier invoice (PDF or photo): the charge lines are read, matched to the cost sheet and shown for review before anything is written.</div>
          {vendorRev && <VendorInvoiceReview rev={vendorRev} lines={lines} tankCount={tankCount} busy={busy} onClose={() => setVendorRev(null)} onConfirm={confirmVendor} />}
          {!quote && <Empty text="The quote is not in the app, so the cost sheet lines are not available - extra costs can still be booked." />}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Section</th><th style={TH}>Cost line</th><th style={TH}>Vendor</th><th style={{ ...TH, textAlign: "right" }}>Quoted</th><th style={{ ...TH, textAlign: "right" }}>Actual</th><th style={TH}>Cur.</th><th style={TH}>Vendor invoice</th><th style={TH}>Inv. date</th><th style={TH}>Payment</th><th style={TH}></th></tr></thead>
              <tbody>
                {lines.map((l) => { const b = bookingFor(l.id) || {}; const quotedJob = l.basis === "TANK" ? l.amount * tankCount : l.amount; const over = b.actual_amount && Number(b.actual_amount) > quotedJob * 1.01; return (
                  <tr key={`${l.id}:${b.updated_at || ""}`}>
                    <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>{l.sectionTitle}</td>
                    <td style={{ ...TD, fontWeight: 600 }}>{l.label}</td>
                    <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 130 }} defaultValue={b.vendor ?? l.vendor ?? ""} onBlur={(e) => e.target.value !== (b.vendor ?? l.vendor ?? "") && saveBk(l, { vendor: e.target.value })} /></td>
                    <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmt(quotedJob)} <span style={{ fontSize: 10, color: "#8a8578" }}>{l.currency}{l.basis === "TANK" ? ` (${fmt(l.amount)} x ${tankCount})` : ""}</span></td>
                    <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 110, textAlign: "right", color: over ? "#C53030" : undefined }} defaultValue={b.actual_amount ?? ""} onBlur={(e) => String(e.target.value) !== String(b.actual_amount ?? "") && saveBk(l, { actual_amount: e.target.value === "" ? null : Number(e.target.value) })} /></td>
                    <td style={TD}><select style={{ ...INPUT, padding: "4px 4px", fontSize: 12, width: 70 }} value={b.actual_currency || l.currency} onChange={(e) => saveBk(l, { actual_currency: e.target.value })}>{["USD", "AED", "OMR", "EUR", "INR", "CNY"].map((c) => <option key={c}>{c}</option>)}</select></td>
                    <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 120 }} defaultValue={b.vendor_invoice_ref ?? ""} onBlur={(e) => e.target.value !== (b.vendor_invoice_ref ?? "") && saveBk(l, { vendor_invoice_ref: e.target.value })} /></td>
                    <td style={TD}><input type="date" style={{ ...INPUT, padding: "4px 6px", fontSize: 12 }} value={b.invoice_date || ""} onChange={(e) => saveBk(l, { invoice_date: e.target.value || null })} /></td>
                    <td style={TD}><select style={{ ...INPUT, padding: "4px 4px", fontSize: 12, width: 100 }} value={b.payment_status || "UNPAID"} onChange={(e) => saveBk(l, { payment_status: e.target.value, paid_date: e.target.value === "PAID" ? todayIso() : null })}>{PAY_STATUS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                    <td style={TD}>{b.file_url && <a href={b.file_url} target="_blank" rel="noreferrer" title={b.file_name || "vendor invoice"} style={{ fontSize: 11, color: "#1f6fb2" }}>file</a>}</td>
                  </tr>); })}
                {bookings.filter((b) => !b.cost_item_id).map((b) => (
                  <tr key={`${b.id}:${b.updated_at || ""}`} style={{ background: "#FFF8EC" }}>
                    <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>EXTRA</td><td style={{ ...TD, fontWeight: 600 }}>{b.label}</td>
                    <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 130 }} defaultValue={b.vendor ?? ""} onBlur={(e) => saveBooking({ ...b, vendor: e.target.value }, actor).then(() => fetchBookings(job.id).then(setBookings))} /></td>
                    <td style={{ ...TD, textAlign: "right", color: "#8a8578" }}>-</td>
                    <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 110, textAlign: "right" }} defaultValue={b.actual_amount ?? ""} onBlur={(e) => saveBooking({ ...b, actual_amount: e.target.value === "" ? null : Number(e.target.value) }, actor).then(() => fetchBookings(job.id).then(setBookings))} /></td>
                    <td style={TD}><select style={{ ...INPUT, padding: "4px 4px", fontSize: 12, width: 70 }} value={b.actual_currency || "USD"} onChange={(e) => saveBooking({ ...b, actual_currency: e.target.value }, actor).then(() => fetchBookings(job.id).then(setBookings))}>{["USD", "AED", "OMR", "EUR", "INR", "CNY"].map((c) => <option key={c}>{c}</option>)}</select></td>
                    <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 120 }} defaultValue={b.vendor_invoice_ref ?? ""} onBlur={(e) => saveBooking({ ...b, vendor_invoice_ref: e.target.value }, actor).then(() => fetchBookings(job.id).then(setBookings))} /></td>
                    <td style={TD}><input type="date" style={{ ...INPUT, padding: "4px 6px", fontSize: 12 }} value={b.invoice_date || ""} onChange={(e) => saveBooking({ ...b, invoice_date: e.target.value || null }, actor).then(() => fetchBookings(job.id).then(setBookings))} /></td>
                    <td style={TD}><select style={{ ...INPUT, padding: "4px 4px", fontSize: 12, width: 100 }} value={b.payment_status || "UNPAID"} onChange={(e) => saveBooking({ ...b, payment_status: e.target.value }, actor).then(() => fetchBookings(job.id).then(setBookings))}>{PAY_STATUS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                    <td style={{ ...TD, whiteSpace: "nowrap" }}>{b.file_url && <a href={b.file_url} target="_blank" rel="noreferrer" title={b.file_name || "vendor invoice"} style={{ fontSize: 11, color: "#1f6fb2", marginRight: 6 }}>file</a>}<button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => delBk(b)}>x</button></td>
                  </tr>))}
                {!lines.length && !bookings.length && <tr><td style={TD} colSpan={10}><Empty text="No cost lines." /></td></tr>}
              </tbody>
              <tfoot><tr><td style={{ ...TD, fontWeight: 800 }} colSpan={3}>Total</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{fmt(quotedTotal)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800, color: actualTotal > quotedTotal ? "#C53030" : "#2E7D5B" }}>{fmt(actualTotal)}</td><td style={TD} colSpan={5}><span style={{ fontSize: 11, color: "#8a8578" }}>amounts in each line's currency; totals assume one currency per job</span></td></tr></tfoot>
            </table>
          </div>
        </Card>
      )}

      {tab === "invoices" && (
        <Card title="Genesis sales invoices" right={<div style={{ display: "flex", gap: 6 }}>{quote && componentsFor(quote, podRebates).filter((c) => c.key !== "FREIGHT").map((c) => <button key={c.key} style={BTN} disabled={busy} onClick={() => newInvoice(c.key)}>+ {c.label.split(" (")[0]}</button>)}<button style={PRIMARY} disabled={busy} onClick={() => newInvoice("FREIGHT")}>+ Freight invoice</button></div>}>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Draft, check, <b>Issue</b> (locks it, records it in the invoice control so the sailing-date gate and the Invoices report see it), then <b>Print / PDF</b>.</div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Invoice</th><th style={TH}>Date</th><th style={TH}>Billed to</th><th style={TH}>Component</th><th style={{ ...TH, textAlign: "right" }}>Total</th><th style={TH}>Status</th><th style={TH}></th></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{i.invoice_number}</td><td style={TD}>{fmtDate(i.invoice_date)}</td><td style={TD}>{i.billing_party}</td><td style={{ ...TD, fontSize: 12 }}>{(COMPONENTS[i.component] || {}).label ? COMPONENTS[i.component].label.split(" (")[0] : i.component}</td>
                  <td style={{ ...TD, textAlign: "right", fontWeight: 700 }}>{money(i.total, i.currency)}</td>
                  <td style={TD}><Pill text={INV_STATUS[i.status][0]} color={INV_STATUS[i.status][1]} />{i.issued_by ? <div style={{ fontSize: 10, color: "#8a8578" }}>{i.issued_by.split("@")[0]} {fmtDate(i.issued_at)}</div> : null}</td>
                  <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}>
                    <button style={{ ...BTN, padding: "2px 8px" }} onClick={() => print(i)}>Print / PDF</button>{" "}
                    {i.status === "DRAFT" && <><button style={{ ...BTN, padding: "2px 8px" }} onClick={() => setEditInv({ ...i })}>Edit</button> <button style={{ ...PRIMARY, padding: "2px 8px" }} disabled={busy} onClick={() => issue(i)}>Issue</button> <button style={{ ...DANGER, padding: "2px 8px" }} onClick={() => delInv(i)}>Delete</button></>}
                    {i.status === "ISSUED" && <button style={{ ...DANGER, padding: "2px 8px" }} onClick={() => cancel(i)}>Cancel</button>}
                  </td>
                </tr>))}
              {!invoices.length && <tr><td style={TD} colSpan={7}><Empty text="No invoices on this job yet." /></td></tr>}
            </tbody>
          </table>
        </Card>
      )}
      {tab === "invoices" && quote && (
        <Card title="Invoice control - what the job has billed, per component" right={<span style={{ fontSize: 11, color: "#8a8578" }}>issued invoices land here automatically; upload one raised outside the app</span>}>
          <InvoicePanel key={`${quote.id}:${job.job_number}`} quote={quote} jobNumber={job.job_number} podRebates={podRebates || {}} containerCount={tankNumbers.length} onChange={() => {}} />
        </Card>
      )}

      {linking && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setLinking(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(720px, 100%)", maxHeight: "85vh", overflowY: "auto" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 6 }}>Link {job.job_number} to its quote</div>
            <input autoFocus value={linkQ} onChange={(e) => setLinkQ(e.target.value)} placeholder="Search quote number, customer, lane\u2026" style={{ ...INPUT, marginBottom: 8 }} />
            <div style={{ display: "grid", gap: 6 }}>
              {quotes.filter((x) => !linkQ.trim() || [x.quoteNumber, x.customer, x.pol, x.pod, x.product].join(" ").toUpperCase().includes(linkQ.trim().toUpperCase())).slice(0, 50).map((x) => (
                <div key={x.id} onClick={() => linkQuote(x)} style={{ border: "1px solid #e0ddd3", borderRadius: 6, padding: "8px 10px", cursor: "pointer" }}>
                  <b style={{ fontFamily: "monospace" }}>{x.quoteNumber || "(unnumbered)"}</b> \u00b7 {x.customer} <span style={{ fontSize: 11, color: "#8a8578" }}>\u00b7 {x.pol} {"\u2192"} {x.pod} \u00b7 {x.product} \u00b7 {x.status}</span>
                </div>))}
            </div>
            <div style={{ textAlign: "right", marginTop: 10 }}><button style={BTN} onClick={() => setLinking(false)}>Cancel</button></div>
          </div>
        </div>
      )}
      {editInv && <InvoiceEditor inv={editInv} setInv={setEditInv} lines={lines} snapshot={s} tankCount={tankCount} busy={busy} onSave={saveInv} onClose={() => setEditInv(null)} onPreview={() => setPreview({ title: editInv.invoice_number, html: buildSalesInvoiceHTML(editInv, job, tankNumbers) })} />}
      {preview && <ReportPreview title={preview.title} fileName={preview.title} html={preview.html} onClose={() => setPreview(null)} />}
    </div>
  );
}

function InvoiceEditor({ inv, setInv, lines, snapshot, tankCount, busy, onSave, onClose, onPreview }) {
  const set = (k, v) => setInv({ ...inv, [k]: v });
  const setLine = (i, k, v) => setInv({ ...inv, lines: inv.lines.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === "qty" || k === "rate" ? { amount: "" } : {}) } : l)) });
  const addLine = (fromCost) => setInv({ ...inv, lines: [...inv.lines, fromCost ? { description: fromCost.label, qty: fromCost.basis === "TANK" ? tankCount : 1, rate: fromCost.amount, amount: "" } : { description: "", qty: 1, rate: "", amount: "" }] });
  const sub = inv.lines.reduce((a, l) => a + lineAmount(l), 0);
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(860px, 100%)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 10 }}>{inv.id ? "Edit invoice" : "New invoice"} <span style={{ fontFamily: "monospace", color: "#8a8578" }}>{inv.invoice_number}</span></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
          <Field label="Invoice number"><input style={{ ...INPUT, fontFamily: "monospace" }} value={inv.invoice_number} onChange={(e) => set("invoice_number", e.target.value)} /></Field>
          <Field label="Invoice date"><input type="date" style={INPUT} value={inv.invoice_date || ""} onChange={(e) => set("invoice_date", e.target.value)} /></Field>
          <Field label="Due date"><input type="date" style={INPUT} value={inv.due_date || ""} onChange={(e) => set("due_date", e.target.value)} /></Field>
          <Field label="Currency"><select style={INPUT} value={inv.currency} onChange={(e) => set("currency", e.target.value)}>{["USD", "AED", "OMR", "EUR", "INR", "CNY"].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Billed to" span><input style={INPUT} value={inv.billing_party || ""} onChange={(e) => set("billing_party", e.target.value)} /></Field>
          <Field label="Billing address" span><textarea style={{ ...INPUT, minHeight: 48 }} value={inv.billing_address || ""} onChange={(e) => set("billing_address", e.target.value)} /></Field>
          <Field label="Customer TRN"><input style={INPUT} value={inv.billing_trn || ""} onChange={(e) => set("billing_trn", e.target.value)} /></Field>
          <Field label="VAT %"><input type="number" style={INPUT} value={inv.vat_pct ?? 0} onChange={(e) => set("vat_pct", e.target.value)} /></Field>
          <Field label="Payment terms"><input style={INPUT} value={inv.payment_terms || ""} onChange={(e) => set("payment_terms", e.target.value)} placeholder="e.g. 30 days from invoice date" /></Field>
          <Field label="Component" hint="which part of the quote this bills"><select style={INPUT} value={inv.component} onChange={(e) => set("component", e.target.value)}>{Object.keys(COMPONENTS).map((k) => <option key={k} value={k}>{COMPONENTS[k].label.split(" (")[0]}</option>)}</select></Field>
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", margin: "14px 0 6px" }}>Lines</div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={TH}>Description</th><th style={{ ...TH, width: 70 }}>Qty</th><th style={{ ...TH, width: 110 }}>Rate</th><th style={{ ...TH, width: 120, textAlign: "right" }}>Amount</th><th style={{ ...TH, width: 30 }}></th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={i}>
                <td style={TD}><input style={INPUT} value={l.description || ""} onChange={(e) => setLine(i, "description", e.target.value)} /></td>
                <td style={TD}><input type="number" style={INPUT} value={l.qty ?? 1} onChange={(e) => setLine(i, "qty", e.target.value)} /></td>
                <td style={TD}><input type="number" style={INPUT} value={l.rate ?? ""} onChange={(e) => setLine(i, "rate", e.target.value)} /></td>
                <td style={{ ...TD, textAlign: "right", fontWeight: 700 }}>{fmt(lineAmount(l))}</td>
                <td style={TD}><button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => setInv({ ...inv, lines: inv.lines.filter((_, j) => j !== i) })}>x</button></td>
              </tr>))}
          </tbody>
          <tfoot><tr><td style={{ ...TD, fontWeight: 800 }} colSpan={3}>Subtotal {inv.currency}{Number(inv.vat_pct) ? ` + VAT ${inv.vat_pct}%` : ""}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{fmt(sub * (1 + (Number(inv.vat_pct) || 0) / 100))}</td><td style={TD} /></tr></tfoot>
        </table>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          <button style={BTN} onClick={() => addLine(null)}>+ Line</button>
          {!lines.length && <span style={{ fontSize: 11, color: "#C53030", alignSelf: "center" }}>No quote linked to this job - link it on the job page to pull the sell rate and cost-sheet lines.</span>}
          {lines.length > 0 && <select style={{ ...INPUT, width: 260 }} value="" onChange={(e) => { const l = lines.find((x) => x.id === e.target.value); if (l) addLine(l); }}><option value="">+ Line from the cost sheet…</option>{lines.map((l) => <option key={l.id} value={l.id}>{l.sectionTitle}: {l.label} ({l.currency} {fmt(l.amount)})</option>)}</select>}
        </div>
        <Field label="Remarks"><textarea style={{ ...INPUT, minHeight: 50, marginTop: 8 }} value={inv.remarks || ""} onChange={(e) => set("remarks", e.target.value)} /></Field>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
          <button style={BTN} onClick={onPreview}>Preview</button>
          <div style={{ display: "flex", gap: 8 }}><button style={BTN} onClick={onClose}>Close</button><button style={PRIMARY} disabled={busy} onClick={() => onSave(true)}>Save draft</button></div>
        </div>
      </div>
    </div>
  );
}
