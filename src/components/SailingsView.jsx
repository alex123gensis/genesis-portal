import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchSailings, upsertSailing, deleteSailing, fetchSlotRates, upsertSlotRate, deleteSlotRate } from "../lib/tanksApi.js";
import { saveWorkbook } from "../lib/saveAs.js";

const INPUT = { width: "100%", padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const CARD = { border: "1px solid #e0ddd3", borderRadius: 8, background: "#fff", padding: 12, marginBottom: 10 };
const BTN = (solid, color = "#231E1E") => ({ padding: "7px 11px", border: solid ? "none" : `1px solid ${color}`, borderRadius: 4, background: solid ? color : "#fff", color: solid ? "#fff" : color, fontWeight: 700, fontSize: 12, cursor: "pointer" });
const TH = { textAlign: "left", padding: "6px 8px", fontSize: 11, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e0ddd3", whiteSpace: "nowrap" };
const TD = { padding: "6px 8px", fontSize: 13, borderBottom: "1px solid #f0ede6", verticalAlign: "top" };
const F = ({ label, children, span }) => <div style={{ gridColumn: span ? "1 / -1" : "auto" }}><label style={LABEL}>{label}</label>{children}</div>;

export const SAILING_STATUS = {
  BOOKING_PENDING: { label: "Booking pending", color: "#C9862A" },
  BOOKED: { label: "Booked", color: "#2B6CB0" },
  ETD_CONFIRMED: { label: "ETD confirmed", color: "#0F766E" },
  SAILED: { label: "Sailed", color: "#2E7D5B" },
  ARRIVED: { label: "Arrived", color: "#231E1E" },
  DELAYED: { label: "Delayed", color: "#C53030" },
  ROLLED: { label: "Rolled", color: "#C53030" },
  CANCELLED: { label: "Cancelled", color: "#718096" },
  CLOSED: { label: "Closed", color: "#718096" },
};
const Pill = ({ s }) => { const d = SAILING_STATUS[s] || { label: s, color: "#8a8578" }; return <span style={{ background: d.color, color: "#fff", padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>{d.label.toUpperCase()}</span>; };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const daysTo = (d) => d ? Math.round((new Date(d + "T00:00:00") - new Date(new Date().toDateString())) / 86400000) : null;

const SAILING_FIELDS = [
  ["job_number", "Job"], ["status", "Status", "status"], ["pol", "POL"], ["pod", "POD"], ["via", "Via"], ["customer", "Customer"], ["product", "Product"],
  ["tank_count", "Tanks", "number"], ["tank_numbers", "Tank numbers", "text", true], ["carrier", "Carrier / VOA"], ["vessel", "Vessel"], ["voyage", "Voyage"],
  ["etd", "ETD", "date"], ["atd", "ATD", "date"], ["eta_pod", "ETA POD", "date"], ["ata_pod", "ATA POD", "date"], ["handler", "Handler"], ["last_update", "Last update", "date"],
  ["source", "Source (mail subject)", "text", true], ["notes", "Notes / action", "area", true],
];
const RATE_FIELDS = [
  ["carrier", "Carrier / VOA"], ["pol", "POL"], ["pod", "POD"], ["via", "Via"], ["rate_usd_per_20", "USD per 20'", "number"], ["rate_basis", "Basis"],
  ["valid_from", "Valid from", "date"], ["valid_until", "Valid until", "date"], ["transit_days", "Transit days", "number"], ["quoted_on", "Quoted on", "date"], ["quoted_by", "Quoted by"],
  ["free_days_pol", "Free days POL", "number"], ["free_days_pod", "Free days POD", "number"], ["demurrage_rate", "Demurrage / detention"], ["service", "Service / vessel", "text", true],
  ["surcharges", "Surcharges", "area", true], ["dg_surcharge", "DG surcharge", "text", true], ["notes", "Notes", "area", true],
];

function EditForm({ fields, value, onSave, onCancel, onDelete }) {
  const [d, setD] = useState(() => { const o = {}; fields.forEach(([k]) => { o[k] = value[k] == null ? "" : String(value[k]); }); return o; });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const save = async () => { setBusy(true); try { await onSave({ ...value, ...d }); } catch (e) { setErr(e.message || String(e)); } setBusy(false); };
  return (
    <div style={{ ...CARD, background: "#faf9f5", borderColor: "#F09128" }}>
      {err && <div style={{ color: "#C53030", fontSize: 12, marginBottom: 8 }}>{err}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        {fields.map(([k, label, type, span]) => (
          <F key={k} label={label} span={span}>
            {type === "status" ? <select style={INPUT} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })}>{Object.entries(SAILING_STATUS).map(([s, v]) => <option key={s} value={s}>{v.label}</option>)}</select>
              : type === "area" ? <textarea style={{ ...INPUT, fontFamily: "inherit", minHeight: 48 }} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
              : <input style={INPUT} type={type === "date" ? "date" : "text"} inputMode={type === "number" ? "decimal" : undefined} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />}
          </F>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
        <button onClick={onCancel} style={{ ...BTN(false), flex: 1 }}>Cancel</button>
        {value.id && onDelete && <button onClick={() => window.confirm("Delete this row?") && onDelete(value.id)} style={{ ...BTN(false, "#C53030"), flex: 1 }}>Delete</button>}
        <button onClick={save} disabled={busy} style={{ ...BTN(true, "#2E7D5B"), flex: 2 }}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}

// Sailings (Alex, 14 Oct): "tracking update and slot rate update from the
// Outlook". Two tables kept in Supabase (migration 071). The app cannot
// read the mailbox: Claude refreshes both from Outlook on request and the
// team edits rows here in between. Tracking rows are per job / booking
// leg; slot rates are per VOA quote.
export default function SailingsView({ tanks, onOpenLifecycle }) {
  const [section, setSection] = useState("tracking");
  const [sailings, setSailings] = useState([]);
  const [rates, setRates] = useState([]);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [handler, setHandler] = useState("");
  const [hideClosed, setHideClosed] = useState(true);
  const [editing, setEditing] = useState(null);
  const [editingRate, setEditingRate] = useState(null);

  const load = async () => {
    try { const [s, r] = await Promise.all([fetchSailings(), fetchSlotRates()]); setSailings(s); setRates(r); setError(null); }
    catch (e) { setError(/sailings|slot_rates|schema cache/i.test(e.message || "") ? "Run Inventory migration 071 (sailings + slot_rates)." : (e.message || String(e))); }
  };
  useEffect(() => { load(); }, []);

  const handlers = useMemo(() => [...new Set(sailings.map((s) => s.handler).filter(Boolean))].sort(), [sailings]);
  const rows = useMemo(() => {
    const q = search.trim().toUpperCase();
    return sailings.filter((s) => (!status || s.status === status) && (!handler || s.handler === handler) && (!hideClosed || !["CLOSED", "CANCELLED"].includes(s.status))
      && (!q || Object.values(s).some((v) => typeof v === "string" && v.toUpperCase().includes(q))));
  }, [sailings, search, status, handler, hideClosed]);
  const kpi = {
    open: sailings.filter((s) => !["ARRIVED", "CLOSED", "CANCELLED"].includes(s.status)).length,
    thisWeek: sailings.filter((s) => s.etd && daysTo(s.etd) >= 0 && daysTo(s.etd) <= 7 && !["SAILED", "ARRIVED", "CLOSED", "CANCELLED"].includes(s.status)).length,
    trouble: sailings.filter((s) => ["DELAYED", "ROLLED"].includes(s.status)).length,
    pending: sailings.filter((s) => s.status === "BOOKING_PENDING").length,
    tanks: sailings.filter((s) => !["ARRIVED", "CLOSED", "CANCELLED"].includes(s.status)).reduce((a, s) => a + (Number(s.tank_count) || 0), 0),
    lastUpdate: sailings.reduce((a, s) => (s.last_update && s.last_update > a ? s.last_update : a), ""),
  };
  const rateRows = useMemo(() => { const q = search.trim().toUpperCase(); return rates.filter((r) => !q || Object.values(r).some((v) => typeof v === "string" && v.toUpperCase().includes(q))); }, [rates, search]);
  const tankStatus = (numbers) => {
    if (!numbers) return null;
    const list = numbers.split(/[\s,;]+/).filter(Boolean);
    const found = list.map((n) => tanks.find((t) => t.tankNumber === n)).filter(Boolean);
    if (!found.length) return null;
    const m = new Map(); found.forEach((t) => m.set(t.status, (m.get(t.status) || 0) + 1));
    return [...m.entries()].map(([s, n]) => `${n} ${s}`).join(" · ");
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sailings.map((s) => { const o = {}; SAILING_FIELDS.forEach(([k, l]) => { o[l] = k === "status" ? (SAILING_STATUS[s[k]]?.label || s[k]) : (s[k] ?? ""); }); return o; })), "Tracking");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rates.map((r) => { const o = {}; RATE_FIELDS.forEach(([k, l]) => { o[l] = r[k] ?? ""; }); return o; })), "Slot rates");
    saveWorkbook(wb, `Sailings-${today()}.xlsx`);
  };
  const saveSailing = async (row) => { await upsertSailing(row); setEditing(null); await load(); };
  const saveRate = async (row) => { await upsertSlotRate(row); setEditingRate(null); await load(); };
  const tab = (k, label, n) => <button key={k} onClick={() => { setSection(k); setSearch(""); }} style={{ ...BTN(section === k), flex: 1 }}>{label}{n !== undefined ? ` (${n})` : ""}</button>;
  const Kpi = ({ label, value, color, sub }) => <div style={{ flex: "1 1 130px", background: "#fff", border: "1px solid #e0ddd3", borderTop: `4px solid ${color}`, borderRadius: 8, padding: "10px 12px" }}><div style={{ fontSize: 22, fontWeight: 800 }}>{value}</div><div style={{ fontSize: 12, color: "#666", fontWeight: 600 }}>{label}</div>{sub && <div style={{ fontSize: 11, color: "#999" }}>{sub}</div>}</div>;

  return (
    <div>
      <div style={{ background: "#DCEAF5", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <span>Sailings — tracking & slot rates <span style={{ fontWeight: 400, fontSize: 12, color: "#666" }}>{kpi.lastUpdate ? `· mailbox read up to ${kpi.lastUpdate}` : ""}</span></span>
        <span style={{ display: "flex", gap: 6 }}>
          <button onClick={exportExcel} style={BTN(false, "#2E7D5B")}>📊 Excel</button>
          <button onClick={() => section === "tracking" ? setEditing({ status: "BOOKING_PENDING", last_update: today() }) : setEditingRate({ quoted_on: today() })} style={BTN(true, "#F09128")}>+ Add</button>
        </span>
      </div>
      <p style={{ fontSize: 13, color: "#666", marginTop: 0 }}>Built from the Outlook mailbox (vessel schedules, pre-alerts, booking confirmations, VOA rate mails). Ask Claude to "check the outlook for sailings" to refresh; edit any row here in between. Rows carry the mail subject they came from.</p>
      {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 10 }}>{error}</div>}
      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>{tab("tracking", "Tracking", sailings.length)}{tab("rates", "Slot rates", rates.length)}</div>

      {section === "tracking" && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            <Kpi label="Open shipments" value={kpi.open} color="#231E1E" sub={`${kpi.tanks} tanks`} />
            <Kpi label="Sailing within 7 days" value={kpi.thisWeek} color="#0F766E" />
            <Kpi label="Delayed / rolled" value={kpi.trouble} color="#C53030" />
            <Kpi label="Booking pending" value={kpi.pending} color="#C9862A" />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
            <input style={{ ...INPUT, flex: 1, minWidth: 200 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search job, tank, vessel, customer, port…" />
            <select style={{ ...INPUT, width: 170 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{Object.entries(SAILING_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            <select style={{ ...INPUT, width: 150 }} value={handler} onChange={(e) => setHandler(e.target.value)}><option value="">All handlers</option>{handlers.map((h) => <option key={h} value={h}>{h}</option>)}</select>
            <label style={{ fontSize: 12, color: "#666", whiteSpace: "nowrap" }}><input type="checkbox" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} /> hide closed</label>
          </div>
          {editing && <EditForm fields={SAILING_FIELDS} value={editing} onSave={saveSailing} onCancel={() => setEditing(null)} onDelete={async (id) => { await deleteSailing(id); setEditing(null); await load(); }} />}
          {rows.length === 0 ? <div style={{ color: "#999", padding: 20, textAlign: "center" }}>Nothing to show.</div> : (
            <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8 }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={TH}>Job · route</th><th style={TH}>Customer / product</th><th style={TH}>Tanks</th><th style={TH}>Vessel</th><th style={TH}>ETD / ATD</th><th style={TH}>ETA</th><th style={TH}>Status</th><th style={TH}>Handler</th><th style={TH}>Action / notes</th><th style={TH}></th></tr></thead>
                <tbody>
                  {rows.map((s) => { const dte = daysTo(s.etd); const ts = tankStatus(s.tank_numbers); return (
                    <tr key={s.id} style={{ background: ["DELAYED", "ROLLED"].includes(s.status) ? "#FFF5F5" : "transparent" }}>
                      <td style={TD}><b style={{ fontFamily: "monospace" }}>{s.job_number || <span style={{ color: "#C9862A" }}>no job no.</span>}</b><div style={{ fontSize: 12, color: "#666" }}>{s.pol || "?"} → {s.pod || "?"}{s.via ? ` via ${s.via}` : ""}</div></td>
                      <td style={{ ...TD, fontSize: 12 }}>{s.customer || "—"}{s.product ? <div style={{ color: "#666" }}>{s.product}</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12 }}>{s.tank_count ?? "—"}{ts ? <div style={{ color: "#2B6CB0", fontSize: 11 }}>{ts}</div> : null}{s.tank_numbers && onOpenLifecycle ? <div style={{ fontSize: 10, color: "#999", maxWidth: 160, whiteSpace: "normal" }}>{s.tank_numbers.split(/[\s,;]+/).filter(Boolean).slice(0, 10).map((n) => <span key={n} onClick={() => onOpenLifecycle(n)} style={{ cursor: "pointer", marginRight: 4, fontFamily: "monospace" }}>{n}</span>)}</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12 }}>{s.vessel || "—"}{s.voyage ? ` / ${s.voyage}` : ""}{s.carrier ? <div style={{ color: "#666" }}>{s.carrier}</div> : null}</td>
                      <td style={{ ...TD, whiteSpace: "nowrap" }}>{s.atd ? <span style={{ color: "#2E7D5B" }}>ATD {s.atd}</span> : s.etd ? <span>ETD {s.etd}{dte != null && dte >= 0 && dte <= 7 ? <span style={{ marginLeft: 4, fontSize: 10, color: "#0F766E", fontWeight: 700 }}>{dte === 0 ? "today" : `in ${dte} d`}</span> : null}</span> : "—"}</td>
                      <td style={{ ...TD, whiteSpace: "nowrap" }}>{s.ata_pod ? <span style={{ color: "#2E7D5B" }}>ATA {s.ata_pod}</span> : s.eta_pod || "—"}</td>
                      <td style={TD}><Pill s={s.status} /></td>
                      <td style={{ ...TD, fontSize: 12 }}>{s.handler || "—"}<div style={{ color: "#999", fontSize: 10 }}>{s.last_update || ""}</div></td>
                      <td style={{ ...TD, fontSize: 12, maxWidth: 320, whiteSpace: "normal" }}>{s.notes || ""}</td>
                      <td style={TD}><button onClick={() => setEditing(s)} style={{ ...BTN(false), padding: "3px 8px", fontSize: 11 }}>Edit</button></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === "rates" && (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <input style={{ ...INPUT, flex: 1 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search carrier, port, vessel…" />
          </div>
          {editingRate && <EditForm fields={RATE_FIELDS} value={editingRate} onSave={saveRate} onCancel={() => setEditingRate(null)} onDelete={async (id) => { await deleteSlotRate(id); setEditingRate(null); await load(); }} />}
          {rateRows.length === 0 ? <div style={{ color: "#999", padding: 20, textAlign: "center" }}>No slot rates yet.</div> : (
            <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8 }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={TH}>Lane</th><th style={TH}>Carrier / VOA</th><th style={{ ...TH, textAlign: "right" }}>USD / 20'</th><th style={TH}>Basis</th><th style={TH}>Service / vessel</th><th style={TH}>Surcharges</th><th style={TH}>Free days · demurrage</th><th style={TH}>Validity</th><th style={TH}>Quoted</th><th style={TH}></th></tr></thead>
                <tbody>
                  {rateRows.map((r) => { const exp = r.valid_until && r.valid_until < today(); return (
                    <tr key={r.id} style={{ opacity: exp ? 0.6 : 1 }}>
                      <td style={TD}><b>{r.pol || "?"} → {r.pod || "?"}</b>{r.via ? <div style={{ fontSize: 11, color: "#666" }}>via {r.via}</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12 }}>{r.carrier}</td>
                      <td style={{ ...TD, textAlign: "right", fontWeight: 700, whiteSpace: "nowrap" }}>{r.rate_usd_per_20 != null ? `$${Number(r.rate_usd_per_20).toLocaleString()}` : "—"}</td>
                      <td style={{ ...TD, fontSize: 12, maxWidth: 200, whiteSpace: "normal" }}>{r.rate_basis || ""}</td>
                      <td style={{ ...TD, fontSize: 12, maxWidth: 220, whiteSpace: "normal" }}>{r.service || ""}{r.transit_days ? <div style={{ color: "#666" }}>{r.transit_days} days</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12, maxWidth: 260, whiteSpace: "normal" }}>{r.surcharges || ""}{r.dg_surcharge ? <div style={{ color: "#C53030" }}>DG: {r.dg_surcharge}</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12 }}>{r.free_days_pol != null || r.free_days_pod != null ? `${r.free_days_pol ?? "—"} / ${r.free_days_pod ?? "—"}` : ""}{r.demurrage_rate ? <div style={{ color: "#666" }}>{r.demurrage_rate}</div> : null}</td>
                      <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap", color: exp ? "#C53030" : "#444" }}>{r.valid_from || ""}{r.valid_until ? ` → ${r.valid_until}` : ""}{exp ? " (expired)" : ""}</td>
                      <td style={{ ...TD, fontSize: 12 }}>{r.quoted_on || ""}<div style={{ color: "#999", fontSize: 10 }}>{r.quoted_by || ""}</div></td>
                      <td style={TD}><button onClick={() => setEditingRate(r)} style={{ ...BTN(false), padding: "3px 8px", fontSize: 11 }}>Edit</button></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
