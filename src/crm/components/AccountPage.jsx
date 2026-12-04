import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { saveContact, deleteContact, deleteActivity, markFollowUp, fileUrl, fmtDate, fmtDateTime, daysSince, money, num, pct, KIND_ICON, KINDS, STAGE_COLOR, STAGES, today } from "../lib/crmApi.js";
import { quoteMoney, monthShort } from "../lib/crmAnalytics.js";
import { BarLineChart, HBarChart, Donut } from "./charts.jsx";
import ActivityForm from "./ActivityForm.jsx";
import AccountEditor from "./AccountEditor.jsx";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Field, Card, Tile, Pill, Msg, Empty } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// One account: header, KPIs, trend chart, lanes, then tabs - Activities (timeline + log), Contacts, Quotes & jobs, Tanks now.
const TABS = [["activity", "Activities"], ["contacts", "Contacts"], ["quotes", "Quotes & jobs"], ["tanks", "Tanks now"]];
const BLANK_CONTACT = { name: "", title: "", department: "", email: "", phone: "", whatsapp: "", is_primary: false, notes: "" };

export default function AccountPage({ account, metrics, contacts, activities, people, podRebates, customerNames, isMgmt, onBack, onChanged, onOpenQuote }) {
  const [tab, setTab] = useState("activity");
  const [logging, setLogging] = useState(null);   // null | {} | activity
  const [editing, setEditing] = useState(false);
  const [cForm, setCForm] = useState(null);
  const [msg, setMsg] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const m = metrics;
  const owner = people.find((p) => p.id === account.owner_id);
  const myContacts = contacts.filter((c) => c.account_id === account.id);
  const myActs = activities.filter((a) => a.account_id === account.id && (!kindFilter || a.kind === kindFilter));
  const openFollow = activities.filter((a) => a.account_id === account.id && !a.follow_up_done && a.follow_up_on);
  const lastMeeting = activities.find((a) => a.account_id === account.id && (a.kind === "MEETING" || a.kind === "VISIT"));
  const lastCall = activities.find((a) => a.account_id === account.id && a.kind === "CALL");
  const chart = useMemo(() => (m.trend || []).map((t) => ({ label: monthShort(t.month), revenue: t.revenue, cost: t.cost, margin: t.margin, tanks: t.tanks })), [m]);
  const quotesRows = useMemo(() => (m.quotes || []).map((q) => ({ q, ...quoteMoney(q, podRebates) })).sort((a, b) => String(b.q.quoteDate || "").localeCompare(String(a.q.quoteDate || ""))), [m, podRebates]);

  const saveC = async () => { if (!cForm.name.trim()) { setMsg("Contact name is required."); return; } try { await saveContact({ ...cForm, account_id: account.id }); setCForm(null); onChanged(); } catch (e) { setMsg(e.message); } };
  const delC = async (c) => { if (!window.confirm(`Remove ${c.name}?`)) return; try { await deleteContact(c.id); onChanged(); } catch (e) { setMsg(e.message); } };
  const delA = async (a) => { if (!window.confirm("Delete this activity?")) return; try { await deleteActivity(a.id); onChanged(); } catch (e) { setMsg(e.message); } };
  const toggleFollow = async (a) => { try { await markFollowUp(a.id, !a.follow_up_done); onChanged(); } catch (e) { setMsg(e.message); } };
  const openFile = async (f) => { try { window.open(await fileUrl(f.path), "_blank"); } catch (e) { setMsg(e.message); } };
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(myActs.map((a) => ({ Date: fmtDateTime(a.happened_at), Type: a.kind, Subject: a.subject, Contact: (contacts.find((c) => c.id === a.contact_id) || {}).name || "", By: a.created_by_name, Minutes: a.minutes || "", Outcome: a.outcome || "", "Next step": a.next_step || "", "Follow up": a.follow_up_on || "", Done: a.follow_up_done ? "yes" : "" }))), "Activities");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(quotesRows.map((r) => ({ Quote: r.q.quoteNumber, Date: r.q.quoteDate, Type: r.type, Status: r.status, POL: r.q.pol, POD: r.q.pod, Product: r.q.product, "Sell / tank": Math.round(r.sell), "Cost / tank": Math.round(r.cost), "Margin / tank": Math.round(r.margin), Jobs: (r.q.jobNumbers || []).join(", ") }))), "Quotes");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(chart.map((c) => ({ Month: c.label, Revenue: Math.round(c.revenue), Cost: Math.round(c.cost), Margin: Math.round(c.margin), Tanks: c.tanks }))), "Monthly");
    saveWorkbook(wb, `CRM-${account.name.replace(/[^\w]+/g, "_")}-${today()}.xlsx`);
  };
  const growth = m.revGrowth;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <button style={{ ...BTN, padding: "3px 9px", marginBottom: 6 }} onClick={onBack}>{"←"} All accounts</button>
          <div style={{ fontSize: 24, fontWeight: 800, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>{account.name} <Pill text={(STAGES.find(([k]) => k === account.stage) || [0, account.stage])[1]} color={STAGE_COLOR[account.stage]} />{account.segment && <Pill text={`Segment ${account.segment}`} color="#231E1E" />}{account.status !== "ACTIVE" && <Pill text={account.status} color="#8a8578" />}</div>
          <div style={{ fontSize: 12, color: "#666", marginTop: 3 }}>{[account.industry, account.city, account.country].filter(Boolean).join(" · ")}{owner ? ` · owner ${owner.name}` : " · no owner"}{account.quotes_name && account.quotes_name !== account.name.toUpperCase() ? ` · on quotes as ${account.quotes_name}` : ""}{(account.tags || []).length ? ` · ${account.tags.join(", ")}` : ""}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button style={PRIMARY} onClick={() => setLogging({})}>+ Log call / meeting</button>
          <button style={BTN} onClick={() => setEditing(true)}>Edit account</button>
          <button style={BTN} onClick={exportExcel}>Excel</button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Tile label="Revenue, last 12 months" value={money(m.rev12)} color="#231E1E" sub={growth === null ? "no prior-year data" : `${growth >= 0 ? "+" : ""}${Math.round(growth * 100)}% vs previous 12`} />
        <Tile label="Margin, last 12 months" value={money(m.margin12)} color={m.margin12 < 0 ? "#C53030" : "#2E7D5B"} sub={m.marginPct !== null ? `${Math.round(m.marginPct * 100)}% of revenue` : ""} />
        <Tile label="Tanks shipped, 12 m" value={num(m.tanks12)} color="#F09128" sub={m.leaseDays12 ? `+ ${num(m.leaseDays12)} lease tank-days` : m.marginPerTank !== null ? `${money(m.marginPerTank)} margin / tank` : ""} />
        <Tile label="Quotes" value={`${m.confirmed} / ${m.quotesCount}`} color="#1f6fb2" sub={`confirmed / total · win rate ${pct(m.winRate)} · ${m.open} open`} />
        <Tile label="Last contact" value={account.last_activity_at ? `${daysSince(account.last_activity_at)} d` : "-"} color={!account.last_activity_at || daysSince(account.last_activity_at) > 30 ? "#C53030" : "#2E7D5B"} sub={lastCall ? `call ${fmtDate(lastCall.happened_at)}` : "no call logged"} />
        <Tile label="Last meeting" value={lastMeeting ? fmtDate(lastMeeting.happened_at) : "-"} color="#6B46C1" sub={lastMeeting ? lastMeeting.subject : "none logged"} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(280px, 1fr)", gap: 14 }}>
        <Card title="Revenue, cost and margin by month" right={<span style={{ fontSize: 11, color: "#8a8578" }}>confirmed quotes, tanks out of depot / lease days - same basis as Profitability</span>}>
          {chart.some((c) => c.revenue || c.cost) ? <BarLineChart data={chart} bars={[{ key: "revenue", label: "Revenue", color: "#231E1E" }, { key: "cost", label: "Cost", color: "#d9d4c7" }]} line={{ key: "margin", label: "Margin", color: "#2E7D5B" }} /> : <Empty text="No shipments in the last 12 months." />}
        </Card>
        <div style={{ display: "grid", gap: 14 }}>
          <Card title="Top lanes (24 m)"><HBarChart items={m.lanes} valueKey="revenue" labelKey="lane" sub={(l) => `${l.tanks} tanks · margin ${money(l.margin)}`} /></Card>
          <Card title="Tanks with this customer now">
            {m.tanksNow.length ? <Donut parts={[{ label: "On lease", value: m.tanksOnLease, color: "#6B46C1" }, { label: "In transit", value: m.tanksInTransit, color: "#1f6fb2" }, { label: "Allocated / export out", value: m.tanksNow.filter((t) => ["MT ALLOCATED", "DEPOT OUT", "EXPORT OUT"].includes(t.status)).length, color: "#F09128" }, { label: "FCL / demurrage", value: m.tanksNow.filter((t) => t.status.startsWith("FCL")).length, color: "#C53030" }]} label={String(m.tanksNow.length)} /> : <Empty text="No tanks on this customer right now." />}
          </Card>
        </div>
      </div>

      {openFollow.length > 0 && <div style={{ background: "#FFF8EC", border: "1px solid #C9862A", borderRadius: 6, padding: 10, fontSize: 12 }}><b>Open follow-ups:</b> {openFollow.map((a) => <span key={a.id} style={{ marginRight: 12, color: a.follow_up_on < today() ? "#C53030" : "#231E1E" }}>{fmtDate(a.follow_up_on)} - {a.next_step || a.subject} <button style={{ ...BTN, padding: "0 6px", fontSize: 10 }} onClick={() => toggleFollow(a)}>done</button></span>)}</div>}

      <div style={{ display: "flex", borderBottom: "2px solid #e0ddd3" }}>
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} style={{ padding: "8px 14px", border: "none", borderBottom: tab === k ? "3px solid #F09128" : "3px solid transparent", background: "transparent", fontWeight: tab === k ? 800 : 600, fontSize: 13, cursor: "pointer", color: "#231E1E", marginBottom: -2 }}>{l}{k === "activity" ? ` (${activities.filter((a) => a.account_id === account.id).length})` : k === "contacts" ? ` (${myContacts.length})` : k === "quotes" ? ` (${m.quotesCount})` : ` (${m.tanksNow.length})`}</button>)}
      </div>

      {tab === "activity" && (
        <Card title="Timeline" right={<select style={{ ...INPUT, width: 150 }} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}><option value="">All types</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}>
          {!myActs.length && <Empty text="Nothing logged yet - use + Log call / meeting." />}
          <div style={{ display: "grid", gap: 8 }}>
            {myActs.map((a) => { const c = contacts.find((x) => x.id === a.contact_id); return (
              <div key={a.id} style={{ display: "grid", gridTemplateColumns: "34px 1fr auto", gap: 10, padding: 10, border: "1px solid #eee", borderRadius: 8, background: a.kind === "MEETING" || a.kind === "VISIT" ? "#F7F3FF" : "#fff" }}>
                <div style={{ fontSize: 20, textAlign: "center", color: "#6B46C1" }}>{KIND_ICON[a.kind]}</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{a.subject} <span style={{ fontSize: 11, color: "#8a8578", fontWeight: 400 }}>{(KINDS.find(([k]) => k === a.kind) || [0, a.kind])[1]} · {fmtDateTime(a.happened_at)}{a.duration_min ? ` · ${a.duration_min} min` : ""}{c ? ` · with ${c.name}` : ""}{a.location ? ` · ${a.location}` : ""} · by {a.created_by_name || a.created_by_email}</span></div>
                  {a.attendees && <div style={{ fontSize: 12, color: "#666" }}>Attendees: {a.attendees}</div>}
                  {a.minutes && <div style={{ fontSize: 13, whiteSpace: "pre-wrap", marginTop: 4 }}>{a.minutes}</div>}
                  {(a.outcome || a.next_step) && <div style={{ fontSize: 12, marginTop: 4 }}>{a.outcome && <span><b>Outcome:</b> {a.outcome} </span>}{a.next_step && <span><b>Next:</b> {a.next_step}</span>}</div>}
                  {a.follow_up_on && <div style={{ fontSize: 12, marginTop: 3, color: a.follow_up_done ? "#2E7D5B" : a.follow_up_on < today() ? "#C53030" : "#B7791F" }}>Follow-up {fmtDate(a.follow_up_on)} {a.follow_up_done ? "- done" : a.follow_up_on < today() ? "- overdue" : ""} <button style={{ ...BTN, padding: "0 6px", fontSize: 10 }} onClick={() => toggleFollow(a)}>{a.follow_up_done ? "reopen" : "mark done"}</button></div>}
                  {(a.files || []).length > 0 && <div style={{ fontSize: 12, marginTop: 3 }}>{a.files.map((f, i) => <button key={i} style={{ ...BTN, padding: "1px 7px", fontSize: 11, marginRight: 4 }} onClick={() => openFile(f)}>{"📎"} {f.name}</button>)}</div>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}><button style={{ ...BTN, padding: "2px 8px", fontSize: 11 }} onClick={() => setLogging(a)}>Edit</button><button style={{ ...DANGER, padding: "2px 8px", fontSize: 11 }} onClick={() => delA(a)}>Delete</button></div>
              </div>); })}
          </div>
        </Card>
      )}

      {tab === "contacts" && (
        <Card title="Contacts" right={<button style={PRIMARY} onClick={() => setCForm({ ...BLANK_CONTACT })}>+ Add contact</button>}>
          {cForm && (
            <div style={{ background: "#FFF8EC", border: "1px solid #C9862A", borderRadius: 6, padding: 10, marginBottom: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                <Field label="Name"><input style={INPUT} value={cForm.name} onChange={(e) => setCForm({ ...cForm, name: e.target.value })} /></Field>
                <Field label="Title"><input style={INPUT} value={cForm.title || ""} onChange={(e) => setCForm({ ...cForm, title: e.target.value })} /></Field>
                <Field label="Department"><input style={INPUT} value={cForm.department || ""} onChange={(e) => setCForm({ ...cForm, department: e.target.value })} /></Field>
                <Field label="E-mail"><input style={INPUT} value={cForm.email || ""} onChange={(e) => setCForm({ ...cForm, email: e.target.value })} /></Field>
                <Field label="Phone"><input style={INPUT} value={cForm.phone || ""} onChange={(e) => setCForm({ ...cForm, phone: e.target.value })} /></Field>
                <Field label="WhatsApp"><input style={INPUT} value={cForm.whatsapp || ""} onChange={(e) => setCForm({ ...cForm, whatsapp: e.target.value })} /></Field>
                <Field label="Notes" span><input style={INPUT} value={cForm.notes || ""} onChange={(e) => setCForm({ ...cForm, notes: e.target.value })} /></Field>
              </div>
              <label style={{ fontSize: 12, display: "block", marginTop: 6 }}><input type="checkbox" checked={!!cForm.is_primary} onChange={(e) => setCForm({ ...cForm, is_primary: e.target.checked })} /> Primary contact</label>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button style={PRIMARY} onClick={saveC}>Save</button><button style={BTN} onClick={() => setCForm(null)}>Cancel</button></div>
            </div>
          )}
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Name</th><th style={TH}>Title</th><th style={TH}>E-mail</th><th style={TH}>Phone</th><th style={TH}>Notes</th><th style={TH}></th></tr></thead>
            <tbody>{myContacts.map((c) => <tr key={c.id}><td style={{ ...TD, fontWeight: 700 }}>{c.name}{c.is_primary ? <Pill text="PRIMARY" color="#2E7D5B" /> : null}</td><td style={TD}>{c.title || ""}{c.department ? ` · ${c.department}` : ""}</td><td style={TD}>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : ""}</td><td style={TD}>{c.phone || ""}{c.whatsapp ? ` · WA ${c.whatsapp}` : ""}</td><td style={{ ...TD, fontSize: 12, color: "#666" }}>{c.notes || ""}</td><td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}><button style={{ ...BTN, padding: "2px 8px" }} onClick={() => setCForm({ ...c })}>Edit</button> <button style={{ ...DANGER, padding: "2px 8px" }} onClick={() => delC(c)}>Remove</button></td></tr>)}
            {!myContacts.length && <tr><td style={TD} colSpan={6}><Empty text="No contacts yet." /></td></tr>}</tbody>
          </table>
        </Card>
      )}

      {tab === "quotes" && (
        <Card title="Quotes" right={<span style={{ fontSize: 11, color: "#8a8578" }}>per-tank sell / cost / margin as on the quote; click to open</span>}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Quote</th><th style={TH}>Date</th><th style={TH}>Type</th><th style={TH}>Lane</th><th style={TH}>Product</th><th style={TH}>Status</th><th style={{ ...TH, textAlign: "right" }}>Sell / tank</th><th style={{ ...TH, textAlign: "right" }}>Margin / tank</th><th style={TH}>Jobs</th></tr></thead>
              <tbody>{quotesRows.map((r) => <tr key={r.q.id} onClick={() => onOpenQuote && onOpenQuote(r.q)} style={{ cursor: onOpenQuote ? "pointer" : "default" }}>
                <td style={{ ...TD, fontWeight: 700, fontFamily: "monospace" }}>{r.q.quoteNumber || "(draft)"}</td><td style={TD}>{fmtDate(r.q.quoteDate)}</td><td style={TD}>{r.type}</td><td style={TD}>{r.q.pol} {"→"} {r.q.pod}</td><td style={{ ...TD, fontSize: 12 }}>{r.q.product || ""}</td>
                <td style={TD}><Pill text={r.status} color={r.status === "CONFIRMED" ? "#2E7D5B" : r.status === "LOST" ? "#C53030" : "#B7791F"} /></td>
                <td style={{ ...TD, textAlign: "right" }}>{money(r.sell)}</td><td style={{ ...TD, textAlign: "right", color: r.margin < 0 ? "#C53030" : "#2E7D5B", fontWeight: 700 }}>{money(r.margin)}</td><td style={{ ...TD, fontSize: 11, fontFamily: "monospace" }}>{(r.q.jobNumbers || []).join(", ")}</td></tr>)}
              {!quotesRows.length && <tr><td style={TD} colSpan={9}><Empty text="No quotes for this name yet." /></td></tr>}</tbody>
            </table>
          </div>
          {m.products.length > 0 && <div style={{ fontSize: 12, color: "#666", marginTop: 8 }}><b>Products quoted:</b> {m.products.map((p) => `${p.product} (${p.quotes})`).join(" · ")}</div>}
        </Card>
      )}

      {tab === "tanks" && (
        <Card title="Tanks on this customer now">
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}>Tank</th><th style={TH}>Status</th><th style={TH}>Job</th><th style={TH}>POL</th><th style={TH}>POD</th><th style={TH}>Depot / location</th><th style={TH}>Since</th></tr></thead>
              <tbody>{m.tanksNow.map((t) => <tr key={t.id}><td style={{ ...TD, fontFamily: "monospace", fontWeight: 700 }}>{t.tankNumber}</td><td style={TD}><Pill text={t.status} color={t.status.startsWith("FCL") ? "#C53030" : t.status === "ON LEASE" ? "#6B46C1" : "#231E1E"} /></td><td style={{ ...TD, fontFamily: "monospace", fontSize: 12 }}>{t.manualJobNumber || ""}</td><td style={TD}>{t.pol || ""}</td><td style={TD}>{t.pod || ""}</td><td style={TD}>{t.depot || t.location || ""}</td><td style={TD}>{fmtDate(t.lastStatusChangeDate)}</td></tr>)}
              {!m.tanksNow.length && <tr><td style={TD} colSpan={7}><Empty text="No tanks with this customer right now." /></td></tr>}</tbody>
            </table>
          </div>
        </Card>
      )}

      {logging && <ActivityForm account={account} contacts={contacts} activity={logging.id ? logging : null} onClose={() => setLogging(null)} onSaved={() => { setLogging(null); onChanged(); }} />}
      {editing && <AccountEditor account={account} people={people} customerNames={customerNames} isMgmt={isMgmt} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} onDeleted={() => { setEditing(false); onBack(); onChanged(); }} />}
    </div>
  );
}
