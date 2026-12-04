import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchDetentionTanks, updateDetentionTank, addDetentionTank, deleteDetentionTank } from "../lib/tanksApi.js";
import { detentionDays, custDays, vendorDays, recovery, cost, net, netPerDay, isOpen, totals, monthlySplit } from "../lib/detention.js";
import { fmt } from "../lib/tankLogic.js";
import { buildReportHTML, downloadReportExcel } from "../lib/reports.js";
import ReportPreview from "./ReportPreview.jsx";
import { saveWorkbook } from "../lib/saveAs.js";

const INPUT = { width: "100%", padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const CARD = { border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", padding: 12, marginBottom: 8 };
const BTN = (solid, color = "#231E1E") => ({ padding: "7px 11px", border: solid ? "none" : `1px solid ${color}`, borderRadius: 4, background: solid ? color : "#fff", color: solid ? "#fff" : color, fontWeight: 700, fontSize: 12, cursor: "pointer" });
const F = ({ label, children }) => <div style={{ marginBottom: 8 }}><label style={LABEL}>{label}</label>{children}</div>;
const money = (n) => `$${fmt(n)}`;
const todayIso = () => new Date().toISOString().slice(0, 10);

const COLUMNS = [
  { key: "job", label: "Job" }, { key: "tank", label: "Tank" }, { key: "vendor", label: "Vendor" }, { key: "customer", label: "Customer" },
  { key: "route", label: "POL → POD" }, { key: "pickup", label: "Pick-up" }, { key: "arrival", label: "Arrival" }, { key: "end", label: "End" },
  { key: "days", label: "Days", align: "right" }, { key: "custTerms", label: "Customer terms" }, { key: "custDays", label: "Cust. days", align: "right" },
  { key: "recovery", label: "Recovery ($)", align: "right" }, { key: "vendorTerms", label: "Vendor terms" }, { key: "vendorDays", label: "Vendor days", align: "right" },
  { key: "cost", label: "Cost ($)", align: "right" }, { key: "net", label: "Net ($)", align: "right" }, { key: "perDay", label: "Net/day now ($)", align: "right" },
  { key: "lumpsum", label: "Lump sum ($)", align: "right" },
];
const toRow = (r) => ({
  job: r.job_number || "—", tank: r.tank_number, vendor: r.vendor || "—", customer: r.customer || "—",
  route: `${r.pol || "?"} → ${r.pod || "?"}`, pickup: r.pickup_date || "—", arrival: r.arrival_date || "—", end: r.end_date || "in detention",
  days: detentionDays(r), custTerms: `${r.cust_free_days || 0} free · $${fmt(Number(r.cust_rate_daily) || 0)}/day`, custDays: custDays(r), recovery: fmt(recovery(r)),
  vendorTerms: `${r.vendor_free_days || 0} free · $${fmt(Number(r.vendor_rate_daily) || 0)}/day`, vendorDays: vendorDays(r), cost: fmt(cost(r)), net: fmt(net(r)),
  perDay: isOpen(r) ? fmt(netPerDay(r)) : "—", lumpsum: fmt(Number(r.lumpsum) || 0),
});

// Detention Project: a special tab for the third-party tanks shipped on
// lump-sum hire to Abu Dhabi from 2025 and held in detention. Freight is
// already booked, so these tanks are NOT in the fleet; only demurrage
// runs here - recovery from the customer, cost to the vendor, net.
export default function DetentionProjectView() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("job"); // job | vendor | customer
  const [selected, setSelected] = useState(null);
  const [showClosed, setShowClosed] = useState(true);
  const [preview, setPreview] = useState(null);
  const [edit, setEdit] = useState(null); // row id being edited
  const [draft, setDraft] = useState({});
  const [adding, setAdding] = useState(false);
  const [bulkEnd, setBulkEnd] = useState(todayIso());
  const [showMonths, setShowMonths] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setRows(await fetchDetentionTanks()); setError(null); }
    catch (e) { setError((e.message || String(e)) + (/(detention_tanks|schema cache)/i.test(e.message || "") ? " — run Inventory migration 064." : "")); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return rows.filter((r) => showClosed || isOpen(r)).filter((r) => !q || [r.tank_number, r.job_number, r.vendor, r.customer, r.pol].some((v) => (v || "").toUpperCase().includes(q)));
  }, [rows, search, showClosed]);
  const keyOf = (r) => (group === "job" ? r.job_number : group === "vendor" ? r.vendor : r.customer) || "—";
  const groups = useMemo(() => {
    const m = new Map();
    filtered.forEach((r) => { const k = keyOf(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [filtered, group]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = selected ? (groups.find(([k]) => k === selected)?.[1] || []) : filtered;
  const T = totals(list);
  const all = totals(rows);

  const months = useMemo(() => {
    const acc = {};
    list.forEach((r) => Object.entries(monthlySplit(r)).forEach(([k, v]) => { const b = (acc[k] ||= { days: 0, recovery: 0, cost: 0 }); b.days += v.days; b.recovery += v.recovery; b.cost += v.cost; }));
    return Object.entries(acc).sort(([a], [b]) => b.localeCompare(a));
  }, [list]);

  const save = async (id) => {
    try { await updateDetentionTank(id, draft); setEdit(null); setDraft({}); await load(); }
    catch (e) { alert("Save failed: " + (e.message || e)); }
  };
  const setEnd = async (r, date) => {
    try { await updateDetentionTank(r.id, { end_date: date || null }); await load(); }
    catch (e) { alert("Save failed: " + (e.message || e)); }
  };
  const endAll = async () => {
    const open = list.filter(isOpen);
    if (!open.length || !bulkEnd) return;
    if (!window.confirm(`Set end date ${bulkEnd} on ${open.length} tank${open.length === 1 ? "" : "s"} still in detention here?`)) return;
    try { for (const r of open) await updateDetentionTank(r.id, { end_date: bulkEnd }); await load(); }
    catch (e) { alert("Stopped: " + (e.message || e)); await load(); }
  };
  const remove = async (r) => {
    if (!window.confirm(`Remove ${r.tank_number} from the detention project? (The record is deleted.)`)) return;
    try { await deleteDetentionTank(r.id); await load(); } catch (e) { alert("Delete failed: " + (e.message || e)); }
  };
  const exportExcel = () => {
    const title = `Detention Project${selected ? ` - ${selected}` : ""}`;
    const wb = XLSX.utils.book_new();
    const data = list.map(toRow);
    const ws = XLSX.utils.json_to_sheet(data.map((r) => Object.fromEntries(COLUMNS.map((c) => [c.label, r[c.key]]))));
    XLSX.utils.book_append_sheet(wb, ws, "Tanks");
    const wm = XLSX.utils.json_to_sheet(months.map(([k, v]) => ({ Month: k, "Tank-days": v.days, "Recovery ($)": Math.round(v.recovery * 100) / 100, "Cost ($)": Math.round(v.cost * 100) / 100, "Net ($)": Math.round((v.recovery - v.cost) * 100) / 100 })));
    XLSX.utils.book_append_sheet(wb, wm, "By month");
    saveWorkbook(wb, `${title.replace(/[^a-zA-Z0-9]+/g, "-")}-${todayIso()}.xlsx`);
  };

  const editor = (r) => (
    <div style={{ background: "#faf9f5", border: "1px solid #e0ddd3", borderRadius: 4, padding: 8, marginTop: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
        {[["vendor", "Vendor"], ["job_number", "Job"], ["customer", "Customer"], ["pol", "POL"], ["pod", "POD"], ["lumpsum", "Lump sum ($)"], ["pickup_date", "Pick-up", "date"], ["arrival_date", "Arrival", "date"],
          ["cust_free_days", "Customer free days"], ["cust_rate_daily", "Customer $/day"], ["vendor_free_days", "Vendor free days"], ["vendor_rate_daily", "Vendor $/day"], ["end_date", "End date", "date"], ["notes", "Notes"]].map(([k, label, type]) => (
          <F key={k} label={label}><input type={type || "text"} style={INPUT} value={draft[k] ?? (r[k] ?? "")} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></F>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={() => (r.id ? save(r.id) : addDetentionTank({ ...draft }).then(() => { setAdding(false); setDraft({}); load(); }).catch((e) => alert("Save failed: " + (e.message || e))))} style={{ ...BTN(true, "#2E7D5B"), flex: 1 }}>Save</button>
        <button onClick={() => { setEdit(null); setAdding(false); setDraft({}); }} style={{ ...BTN(false), flex: 1 }}>Cancel</button>
      </div>
    </div>
  );

  return (
    <div>
      <div style={{ background: "#FDF0E3", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span>Detention Project — Abu Dhabi ({all.tanks} tanks · {all.open} still in detention)</span>
        <span style={{ fontWeight: 400, fontSize: 12, color: "#666" }}>Freight already booked · only demurrage runs here · not part of the fleet</span>
      </div>
      {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 10 }}>{error}</div>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
        {[["Recovery to date", money(T.recovery), "#2E7D5B"], ["Vendor cost to date", money(T.cost), "#C53030"], ["Net to date", money(T.net), T.net < 0 ? "#C53030" : "#2E7D5B"], ["Net per day now", `${money(T.perDay)} (${T.open} open)`, "#6B46C1"], ["Tank-days", T.days.toLocaleString(), "#231E1E"]].map(([l, v, c]) => (
          <div key={l} style={{ flex: "1 1 150px", background: "#fff", border: "1px solid #e0ddd3", borderTop: `4px solid ${c}`, borderRadius: 8, padding: "10px 12px" }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{v}</div><div style={{ fontSize: 12, color: "#666", marginTop: 2 }}>{l}{selected ? ` · ${selected}` : ""}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input style={{ ...INPUT, width: 240 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tank, job, vendor, customer…" />
        {[["job", "By Job"], ["vendor", "By Vendor"], ["customer", "By Customer"]].map(([k, l]) => <button key={k} onClick={() => { setGroup(k); setSelected(null); }} style={BTN(group === k)}>{l}</button>)}
        <label style={{ fontSize: 12, color: "#666" }}><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> show ended</label>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <button onClick={() => setShowMonths((s) => !s)} style={BTN(false, "#6B46C1")}>{showMonths ? "Hide" : "By month"}</button>
          <button onClick={() => setPreview({ title: `Detention Project${selected ? ` - ${selected}` : ""}`, html: buildReportHTML(`Detention Project${selected ? ` - ${selected}` : ""}`, COLUMNS, list.map(toRow)) })} style={BTN(false)}>📄 PDF</button>
          <button onClick={exportExcel} style={BTN(false, "#2E7D5B")}>📊 Excel</button>
          <button onClick={() => { setAdding(true); setDraft({ pod: "ABU DHABI" }); }} style={BTN(false, "#F09128")}>+ Add tank</button>
        </span>
      </div>
      {adding && <div style={CARD}><b>New detention tank</b><F label="Tank number"><input style={INPUT} value={draft.tank_number || ""} onChange={(e) => setDraft({ ...draft, tank_number: e.target.value })} /></F>{editor({})}</div>}

      {showMonths && (
        <div style={{ ...CARD, overflowX: "auto" }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>By month{selected ? ` — ${selected}` : ""}</div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead><tr style={{ background: "#f0f0f0" }}>{["Month", "Tank-days", "Recovery", "Cost", "Net"].map((h) => <th key={h} style={{ textAlign: h === "Month" ? "left" : "right", padding: "4px 8px" }}>{h}</th>)}</tr></thead>
            <tbody>{months.map(([k, v]) => <tr key={k} style={{ borderBottom: "1px solid #eee" }}><td style={{ padding: "4px 8px" }}>{k}</td><td style={{ textAlign: "right", padding: "4px 8px" }}>{v.days}</td><td style={{ textAlign: "right", padding: "4px 8px" }}>{money(v.recovery)}</td><td style={{ textAlign: "right", padding: "4px 8px" }}>{money(v.cost)}</td><td style={{ textAlign: "right", padding: "4px 8px", fontWeight: 700, color: v.recovery - v.cost < 0 ? "#C53030" : "#2E7D5B" }}>{money(v.recovery - v.cost)}</td></tr>)}</tbody>
          </table>
        </div>
      )}

      {loading && <div style={{ color: "#999" }}>Loading…</div>}
      {!loading && !selected && (
        <>
          {groups.length === 0 && <div style={{ textAlign: "center", color: "#999", padding: 20 }}>No detention tanks{search ? " match" : " loaded yet"}.</div>}
          {groups.map(([k, lst]) => { const t = totals(lst); return (
            <div key={k} onClick={() => setSelected(k)} style={{ ...CARD, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span><b style={{ fontFamily: group === "job" ? "monospace" : "inherit" }}>{k}</b> <span style={{ color: "#666", fontSize: 12 }}>· {t.tanks} tank{t.tanks === 1 ? "" : "s"} · {t.open} open</span></span>
              <span style={{ fontSize: 12 }}>recovery <b style={{ color: "#2E7D5B" }}>{money(t.recovery)}</b> · cost <b style={{ color: "#C53030" }}>{money(t.cost)}</b> · net <b style={{ color: t.net < 0 ? "#C53030" : "#2E7D5B" }}>{money(t.net)}</b> · {money(t.perDay)}/day</span>
            </div>
          ); })}
        </>
      )}
      {!loading && selected && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
            <button onClick={() => setSelected(null)} style={BTN(false)}>← All</button>
            <b style={{ fontFamily: group === "job" ? "monospace" : "inherit" }}>{selected}</b>
            <span style={{ fontSize: 12, color: "#666" }}>{list.length} tanks · {T.open} open</span>
            {T.open > 0 && (
              <span style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
                End date for all {T.open} open: <input type="date" style={{ ...INPUT, width: 150 }} value={bulkEnd} onChange={(e) => setBulkEnd(e.target.value)} />
                <button onClick={endAll} style={BTN(true, "#C53030")}>Apply</button>
              </span>
            )}
          </div>
          {list.map((r) => (
            <div key={r.id} style={CARD}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span><b style={{ fontFamily: "monospace" }}>{r.tank_number}</b> <span style={{ fontSize: 12, color: "#666" }}>· {r.vendor || "—"} · {r.customer || "—"} · {r.job_number || "—"} · {r.pol || "?"} → {r.pod || "?"}</span></span>
                <span style={{ background: isOpen(r) ? "#C53030" : "#718096", color: "#fff", padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 700 }}>{isOpen(r) ? `IN DETENTION · day ${detentionDays(r)}` : `ENDED ${r.end_date} · ${detentionDays(r)} days`}</span>
              </div>
              <div style={{ fontSize: 12, color: "#444", display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
                <span>Arrived {r.arrival_date || "—"}</span>
                <span>Customer: {r.cust_free_days || 0} free · ${fmt(Number(r.cust_rate_daily) || 0)}/day · {custDays(r)} days · <b style={{ color: "#2E7D5B" }}>{money(recovery(r))}</b></span>
                <span>Vendor: {r.vendor_free_days || 0} free · ${fmt(Number(r.vendor_rate_daily) || 0)}/day · {vendorDays(r)} days · <b style={{ color: "#C53030" }}>{money(cost(r))}</b></span>
                <span>Net <b style={{ color: net(r) < 0 ? "#C53030" : "#2E7D5B" }}>{money(net(r))}</b>{isOpen(r) && <> · {money(netPerDay(r))}/day now</>}</span>
                {r.lumpsum ? <span style={{ color: "#999" }}>lump sum {money(Number(r.lumpsum))} (booked)</span> : null}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "flex-end", marginTop: 8, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 160px" }}><label style={LABEL}>End date (empty-in / release)</label><input type="date" style={INPUT} value={r.end_date || ""} onChange={(e) => setEnd(r, e.target.value)} /></div>
                <button onClick={() => { setEdit(r.id); setDraft({}); }} style={BTN(false)}>Edit terms</button>
                <button onClick={() => remove(r)} style={BTN(false, "#C53030")}>Remove</button>
              </div>
              {edit === r.id && editor(r)}
            </div>
          ))}
        </>
      )}
      {preview && <ReportPreview title={preview.title} html={preview.html} onClose={() => setPreview(null)} />}
    </div>
  );
}
