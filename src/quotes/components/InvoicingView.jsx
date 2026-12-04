import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchJobs, fetchSalesInvoices, fetchAllBookings, fetchReceivables, recordPayment, snapshotOf, quoteCostLines, JOB_STATUS, INV_STATUS } from "../lib/jobsApi.js";
import { fmt, quoteJobNumbers } from "../lib/quoteLogic.js";
import { INPUT, BTN, PRIMARY, TH, TD, Card, Tile, Pill, Msg, Empty } from "../../hr/components/ui.jsx";
import BulkInvoiceUpload from "./BulkInvoiceUpload.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Invoicing (Finance) - ported from the original Tank App's Finance > Job Invoice / Job Cost Booking:
// jobs to be invoiced (grouped by POD), already invoiced, the invoice register with payments received, cost booking pending.
const fmtDate = (iso) => (iso ? new Date(String(iso).length > 10 ? iso : iso + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const money = (n, cur = "USD") => `${cur === "USD" ? "$" : cur + " "}${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const TABS = [["todo", "To be invoiced"], ["done", "Invoiced jobs"], ["register", "Invoice register & payments"], ["costs", "Cost booking pending"], ["bulk", "Bulk upload"]];

export default function InvoicingView({ quotes, podRebates, tanks = [], onOpenJob }) {
  const [jobs, setJobs] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [recv, setRecv] = useState(null);
  const [tab, setTab] = useState("todo");
  const [q, setQ] = useState("");
  const [pay, setPay] = useState(null);   // { inv, amount, date, ref }
  const [msg, setMsg] = useState("");
  const load = async () => { try { const [j, i, b, r] = await Promise.all([fetchJobs(), fetchSalesInvoices(), fetchAllBookings().catch(() => []), fetchReceivables().catch(() => null)]); setJobs(j); setInvoices(i); setBookings(b); setRecv(r); } catch (e) { setMsg(e.message); } };
  useEffect(() => { load(); }, []);
  const quoteById = useMemo(() => Object.fromEntries(quotes.map((x) => [x.id, x])), [quotes]);
  const snap = (j) => { const lq = (j.quote_id && quoteById[j.quote_id]) || quotes.find((x) => quoteJobNumbers(x).some((n) => n.toUpperCase() === j.job_number)) || null; return (j.snapshot && j.snapshot.takenAt) ? j.snapshot : lq ? { ...(j.snapshot || {}), ...snapshotOf(lq, podRebates) } : (j.snapshot || {}); };
  const tankCount = (j) => tanks.filter((t) => String(t.manualJobNumber || "").trim().toUpperCase() === j.job_number).length || j.tanks_required || 0;
  const invByJob = useMemo(() => { const m = {}; invoices.forEach((i) => { (m[i.job_id] ||= []).push(i); }); return m; }, [invoices]);
  const match = (j) => !q.trim() || [j.job_number, j.customer, (snap(j).pol || ""), (snap(j).pod || "")].join(" ").toUpperCase().includes(q.trim().toUpperCase());

  const active = jobs.filter((j) => j.status !== "CANCELLED" && match(j));
  const todo = active.filter((j) => j.status !== "PENDING_ALLOCATION" && !(invByJob[j.id] || []).some((i) => i.status === "ISSUED")).map((j) => ({ j, s: snap(j), n: tankCount(j) }));
  const done = active.filter((j) => (invByJob[j.id] || []).some((i) => i.status === "ISSUED")).map((j) => ({ j, s: snap(j), n: tankCount(j), inv: invByJob[j.id] }));
  const todoByPod = useMemo(() => { const m = new Map(); todo.forEach((x) => { const k = x.s.pod || "Unspecified"; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m.entries()].sort((a, b) => b[1].length - a[1].length); }, [todo]);
  const todoValue = todo.reduce((a, x) => a + (Number(x.s.customerSellUsd || x.s.sellPerTankUsd) || 0) * x.n, 0);
  const costPending = active.filter((j) => j.status === "IN_PROGRESS" || j.status === "COMPLETED").map((j) => { const lq = (j.quote_id && quoteById[j.quote_id]) || quotes.find((x) => quoteJobNumbers(x).some((n) => n.toUpperCase() === j.job_number)) || null; const lines = lq ? quoteCostLines(lq) : []; const booked = bookings.filter((b) => b.job_id === j.id && b.cost_item_id && b.actual_amount !== null && b.actual_amount !== undefined).length; return { j, s: snap(j), lines: lines.length, booked }; }).filter((x) => x.lines > 0 && x.booked < x.lines);
  const register = invoices.filter((i) => { const j = jobs.find((x) => x.id === i.job_id); return !q.trim() || [i.invoice_number, i.billing_party, j && j.job_number].join(" ").toUpperCase().includes(q.trim().toUpperCase()); });

  const savePay = async () => { try { await recordPayment(pay.inv.id, { paid_amount: pay.amount, paid_date: pay.date, payment_ref: pay.ref, payment_notes: pay.notes }); setPay(null); setMsg("Payment recorded."); await load(); } catch (e) { setMsg(e.message); } };
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invoices.map((i) => { const j = jobs.find((x) => x.id === i.job_id) || {}; return { Invoice: i.invoice_number, Date: i.invoice_date || "", Due: i.due_date || "", Job: j.job_number || "", Customer: i.billing_party || "", Component: i.component, Currency: i.currency, Subtotal: Number(i.subtotal), VAT: Number(i.vat_amount), Total: Number(i.total), Paid: Number(i.paid_amount || 0), "Paid on": i.paid_date || "", Outstanding: i.status === "ISSUED" ? Number(i.total) - Number(i.paid_amount || 0) : 0, Status: i.status, "Issued by": i.issued_by || "" }; })), "Invoices");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(todo.map((x) => ({ Job: x.j.job_number, Customer: x.j.customer || x.s.customer, POL: x.s.pol, POD: x.s.pod, Tanks: x.n, "Sell / tank": Number(x.s.customerSellUsd || x.s.sellPerTankUsd) || 0, "To invoice (est.)": (Number(x.s.customerSellUsd || x.s.sellPerTankUsd) || 0) * x.n, Status: JOB_STATUS[x.j.status][0] }))), "To be invoiced");
    saveWorkbook(wb, `Genesis-Invoicing-${today()}.xlsx`);
  };
  const JobRow = ({ x, badge }) => (
    <div onClick={() => onOpenJob(x.j.job_number, "invoices")} style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", padding: "8px 10px", border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", cursor: "pointer", marginBottom: 6 }}>
      <div><b style={{ fontFamily: "monospace" }}>{x.j.job_number}</b> <span style={{ color: "#444" }}>{x.j.customer || x.s.customer}</span><div style={{ fontSize: 11, color: "#8a8578" }}>{x.s.pol || "?"} {"→"} {x.s.pod || "?"}{x.s.product ? ` · ${x.s.product}` : ""} · {x.n} tank{x.n === 1 ? "" : "s"} · {JOB_STATUS[x.j.status][0]}</div></div>
      <div style={{ textAlign: "right" }}>{badge}<div style={{ fontSize: 11, color: "#8a8578" }}>{x.s.customerSellUsd || x.s.sellPerTankUsd ? `est. ${money((Number(x.s.customerSellUsd || x.s.sellPerTankUsd) || 0) * x.n)}` : ""}</div></div>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Tile label="Jobs to be invoiced" value={todo.length} color="#C53030" sub={`est. ${money(todoValue)}`} onClick={() => setTab("todo")} />
        <Tile label="Issued this month" value={money(recv ? recv.issued_this_month : 0)} color="#2E7D5B" onClick={() => setTab("register")} />
        <Tile label="Outstanding" value={money(recv ? recv.outstanding : 0)} color="#B7791F" sub={`${recv ? recv.issued_count : 0} issued invoices`} onClick={() => setTab("register")} />
        <Tile label="Overdue" value={money(recv ? recv.overdue : 0)} color={recv && recv.overdue > 0 ? "#C53030" : "#8a8578"} sub={`${recv ? recv.overdue_count : 0} invoices past due date`} onClick={() => setTab("register")} />
        <Tile label="Cost booking pending" value={costPending.length} color="#1f6fb2" sub="jobs with unbooked cost lines" onClick={() => setTab("costs")} />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", borderBottom: "2px solid #e0ddd3", flex: 1 }}>
          {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} style={{ padding: "8px 14px", border: "none", borderBottom: tab === k ? "3px solid #F09128" : "3px solid transparent", background: "transparent", fontWeight: tab === k ? 800 : 600, fontSize: 13, cursor: "pointer", color: "#231E1E", marginBottom: -2 }}>{l}</button>)}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search job, customer, invoice…" style={{ ...INPUT, width: 220 }} />
        <button style={BTN} onClick={exportExcel}>Excel</button>
      </div>

      {tab === "todo" && (
        <Card title={`Jobs to be invoiced (${todo.length})`}>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Jobs with tanks allocated and no issued Genesis invoice yet, grouped by destination. Click a job to create its invoice.</div>
          {!todo.length && <Empty text="Nothing pending - every allocated job has an issued invoice." />}
          {todoByPod.map(([pod, list]) => <div key={pod} style={{ marginBottom: 10 }}><div style={{ fontWeight: 800, fontSize: 12, color: "#8a8578", margin: "6px 0" }}>{pod} ({list.length})</div>{list.map((x) => <JobRow key={x.j.id} x={x} badge={<Pill text={(x.j.status === "COMPLETED" ? "SHIPPED - " : "") + "NOT INVOICED"} color="#C53030" />} />)}</div>)}
        </Card>
      )}
      {tab === "done" && (
        <Card title={`Invoiced jobs (${done.length})`}>
          {!done.length && <Empty text="No job has an issued invoice yet." />}
          {done.map((x) => { const issued = x.inv.filter((i) => i.status === "ISSUED"); const tot = issued.reduce((a, i) => a + Number(i.total), 0), paid = issued.reduce((a, i) => a + Number(i.paid_amount || 0), 0); return <JobRow key={x.j.id} x={x} badge={<Pill text={`${issued.length} INVOICE${issued.length === 1 ? "" : "S"} · ${money(tot)}${paid >= tot - 0.005 ? " · PAID" : paid > 0 ? ` · ${money(tot - paid)} DUE` : " · UNPAID"}`} color={paid >= tot - 0.005 ? "#2E7D5B" : "#B7791F"} />} />; })}
        </Card>
      )}
      {tab === "register" && (
        <Card title={`Invoice register (${register.length})`}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Invoice</th><th style={TH}>Date / due</th><th style={TH}>Job</th><th style={TH}>Billed to</th><th style={{ ...TH, textAlign: "right" }}>Total</th><th style={{ ...TH, textAlign: "right" }}>Paid</th><th style={{ ...TH, textAlign: "right" }}>Outstanding</th><th style={TH}>Status</th><th style={TH}></th></tr></thead>
              <tbody>
                {register.map((i) => { const j = jobs.find((x) => x.id === i.job_id) || {}; const out = i.status === "ISSUED" ? Number(i.total) - Number(i.paid_amount || 0) : 0; const overdue = i.status === "ISSUED" && out > 0.005 && i.due_date && i.due_date < today(); return (
                  <tr key={i.id}>
                    <td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{i.invoice_number}</td>
                    <td style={{ ...TD, fontSize: 12 }}>{fmtDate(i.invoice_date)}{i.due_date ? <div style={{ color: overdue ? "#C53030" : "#8a8578" }}>due {fmtDate(i.due_date)}</div> : null}</td>
                    <td style={{ ...TD, fontFamily: "monospace", fontSize: 12, cursor: "pointer" }} onClick={() => j.job_number && onOpenJob(j.job_number, "invoices")}>{j.job_number || "?"}</td>
                    <td style={TD}>{i.billing_party}</td>
                    <td style={{ ...TD, textAlign: "right" }}>{money(i.total, i.currency)}</td>
                    <td style={{ ...TD, textAlign: "right", color: "#2E7D5B" }}>{Number(i.paid_amount) ? money(i.paid_amount, i.currency) : "-"}{i.paid_date ? <div style={{ fontSize: 10, color: "#8a8578" }}>{fmtDate(i.paid_date)}</div> : null}</td>
                    <td style={{ ...TD, textAlign: "right", fontWeight: 700, color: overdue ? "#C53030" : out > 0 ? "#B7791F" : "#8a8578" }}>{i.status === "ISSUED" ? money(out, i.currency) : "-"}</td>
                    <td style={TD}><Pill text={overdue ? "OVERDUE" : INV_STATUS[i.status][0]} color={overdue ? "#C53030" : INV_STATUS[i.status][1]} /></td>
                    <td style={{ ...TD, textAlign: "right" }}>{i.status === "ISSUED" && <button style={{ ...BTN, padding: "2px 8px" }} onClick={() => setPay({ inv: i, amount: String(i.paid_amount || i.total), date: i.paid_date || today(), ref: i.payment_ref || "", notes: i.payment_notes || "" })}>Record payment</button>}</td>
                  </tr>); })}
                {!register.length && <tr><td style={TD} colSpan={9}><Empty text="No invoices yet." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {tab === "bulk" && (
        <Card title="Bulk upload customer invoices">
          <BulkInvoiceUpload jobs={jobs} quotes={quotes} podRebates={podRebates} onSaved={load} />
        </Card>
      )}
      {tab === "costs" && (
        <Card title={`Cost booking pending (${costPending.length})`}>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Jobs in progress or completed where some cost-sheet lines have no actual vendor cost booked yet. Click to book.</div>
          {!costPending.length && <Empty text="Every running job has its costs booked." />}
          {costPending.map((x) => <div key={x.j.id} onClick={() => onOpenJob(x.j.job_number, "costs")} style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", padding: "8px 10px", border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", cursor: "pointer", marginBottom: 6 }}><div><b style={{ fontFamily: "monospace" }}>{x.j.job_number}</b> <span style={{ color: "#444" }}>{x.j.customer || x.s.customer}</span><div style={{ fontSize: 11, color: "#8a8578" }}>{x.s.pol || "?"} {"→"} {x.s.pod || "?"} · {JOB_STATUS[x.j.status][0]}</div></div><Pill text={`${x.booked} / ${x.lines} LINES BOOKED`} color={x.booked ? "#B7791F" : "#C53030"} /></div>)}
        </Card>
      )}

      {pay && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setPay(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(440px, 100%)" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>Payment received - {pay.inv.invoice_number}</div>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>Invoice total {money(pay.inv.total, pay.inv.currency)} · {pay.inv.billing_party}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label style={{ fontSize: 10, fontWeight: 700, color: "#8a8578" }}>AMOUNT PAID (TOTAL SO FAR)</label><input type="number" style={INPUT} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></div>
              <div><label style={{ fontSize: 10, fontWeight: 700, color: "#8a8578" }}>DATE</label><input type="date" style={INPUT} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></div>
              <div style={{ gridColumn: "1 / -1" }}><label style={{ fontSize: 10, fontWeight: 700, color: "#8a8578" }}>REFERENCE (bank / cheque)</label><input style={INPUT} value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} /></div>
              <div style={{ gridColumn: "1 / -1" }}><label style={{ fontSize: 10, fontWeight: 700, color: "#8a8578" }}>NOTES</label><input style={INPUT} value={pay.notes} onChange={(e) => setPay({ ...pay, notes: e.target.value })} /></div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}><button style={BTN} onClick={() => setPay(null)}>Cancel</button><button style={PRIMARY} onClick={savePay}>Save</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
