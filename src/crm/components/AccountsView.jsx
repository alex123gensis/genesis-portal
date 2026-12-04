import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fmtDate, daysSince, money, num, pct, STAGES, STAGE_COLOR, SEGMENTS, today } from "../lib/crmApi.js";
import { emptyMetrics, keyOf } from "../lib/crmAnalytics.js";
import { Sparkline } from "./charts.jsx";
import AccountEditor from "./AccountEditor.jsx";
import { INPUT, BTN, PRIMARY, TH, TD, Tile, Pill, Empty } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Accounts list: search, filters, sortable money columns, sparkline trend, last contact; click -> account page.
const SORTS = [["rev12", "Revenue 12 m"], ["margin12", "Margin 12 m"], ["tanks12", "Tanks 12 m"], ["last", "Last contact"], ["name", "Name"], ["follow", "Next follow-up"]];
export default function AccountsView({ accounts, analytics, people, customerNames, isMgmt, onOpen, onChanged, initialFilter }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState(initialFilter?.kind || "");
  const [stage, setStage] = useState(initialFilter?.stage || "");
  const [owner, setOwner] = useState("");
  const [segment, setSegment] = useState("");
  const [status, setStatus] = useState(initialFilter?.status || "ACTIVE");
  const [sort, setSort] = useState("rev12");
  const [creating, setCreating] = useState(false);
  const metricsOf = (a) => analytics.byKey.get(keyOf(a)) || emptyMetrics(keyOf(a));
  const rows = useMemo(() => accounts.map((a) => ({ a, m: metricsOf(a) })).filter(({ a, m }) =>
    (!kind || a.kind === kind) && (!stage || a.stage === stage) && (!owner || (owner === "none" ? !a.owner_id : a.owner_id === owner)) && (!segment || a.segment === segment) && (!status || a.status === status) &&
    (!q.trim() || [a.name, a.quotes_name, a.country, a.city, a.industry, (a.tags || []).join(" ")].join(" ").toUpperCase().includes(q.trim().toUpperCase())))
    .sort((x, y) => sort === "name" ? x.a.name.localeCompare(y.a.name) : sort === "last" ? String(x.a.last_activity_at || "").localeCompare(String(y.a.last_activity_at || "")) : sort === "follow" ? String(x.a.next_follow_up || "9").localeCompare(String(y.a.next_follow_up || "9")) : (y.m[sort] || 0) - (x.m[sort] || 0)),
  [accounts, analytics, kind, stage, owner, segment, status, q, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = rows.reduce((s, r) => ({ rev: s.rev + r.m.rev12, margin: s.margin + r.m.margin12, tanks: s.tanks + r.m.tanks12 }), { rev: 0, margin: 0, tanks: 0 });
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(({ a, m }) => ({ Account: a.name, Kind: a.kind, Stage: a.stage, Status: a.status, Segment: a.segment || "", Owner: (people.find((p) => p.id === a.owner_id) || {}).name || "", Country: a.country || "", Industry: a.industry || "", "Revenue 12m": Math.round(m.rev12), "Margin 12m": Math.round(m.margin12), "Tanks 12m": m.tanks12, "Revenue prev 12m": Math.round(m.revPrev), "Quotes": m.quotesCount, Confirmed: m.confirmed, "Win rate": m.winRate === null ? "" : Math.round(m.winRate * 100) + "%", "Last quote": m.lastQuote || "", "Tanks now": m.tanksNow.length, "Last contact": a.last_activity_at ? a.last_activity_at.slice(0, 10) : "", "Next follow-up": a.next_follow_up || "", Tags: (a.tags || []).join(", ") }))), "Accounts");
    saveWorkbook(wb, `CRM-Accounts-${today()}.xlsx`);
  };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Tile label="Accounts shown" value={rows.length} color="#231E1E" />
        <Tile label="Revenue, 12 m" value={money(totals.rev)} color="#F09128" />
        <Tile label="Margin, 12 m" value={money(totals.margin)} color="#2E7D5B" />
        <Tile label="Tanks, 12 m" value={num(totals.tanks)} color="#1f6fb2" />
        <Tile label="Not contacted 30 d+" value={rows.filter(({ a }) => a.status === "ACTIVE" && (!a.last_activity_at || daysSince(a.last_activity_at) > 30)).length} color="#C53030" />
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, country, industry, tag…" style={{ ...INPUT, flex: "2 1 220px", width: "auto" }} />
        <select style={{ ...INPUT, width: 130 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Customers + prospects</option><option value="CUSTOMER">Customers</option><option value="PROSPECT">Prospects</option></select>
        <select style={{ ...INPUT, width: 130 }} value={stage} onChange={(e) => setStage(e.target.value)}><option value="">Any stage</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select style={{ ...INPUT, width: 120 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><option value="ACTIVE">Active</option><option value="DORMANT">Dormant</option><option value="CLOSED">Closed</option></select>
        <select style={{ ...INPUT, width: 140 }} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Any owner</option><option value="none">Unassigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select style={{ ...INPUT, width: 120 }} value={segment} onChange={(e) => setSegment(e.target.value)}><option value="">Any segment</option>{SEGMENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select style={{ ...INPUT, width: 150 }} value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map(([k, l]) => <option key={k} value={k}>Sort: {l}</option>)}</select>
        <span style={{ flex: 1 }} />
        <button style={BTN} onClick={exportExcel}>Excel</button>
        <button style={PRIMARY} onClick={() => setCreating(true)}>+ New account</button>
      </div>
      <div style={{ background: "#fff", border: "1px solid #e0ddd3", borderRadius: 8, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={TH}>Account</th><th style={TH}>Owner</th><th style={{ ...TH, textAlign: "right" }}>Revenue 12 m</th><th style={{ ...TH, textAlign: "right" }}>Margin 12 m</th><th style={{ ...TH, textAlign: "right" }}>Tanks 12 m</th><th style={TH}>Trend</th><th style={TH}>Quotes</th><th style={TH}>Tanks now</th><th style={TH}>Last contact</th><th style={TH}>Next follow-up</th></tr></thead>
          <tbody>
            {rows.map(({ a, m }) => { const d = daysSince(a.last_activity_at); const o = people.find((p) => p.id === a.owner_id); return (
              <tr key={a.id} onClick={() => onOpen(a)} style={{ cursor: "pointer" }} onMouseEnter={(e) => { e.currentTarget.style.background = "#faf9f5"; }} onMouseLeave={(e) => { e.currentTarget.style.background = ""; }}>
                <td style={TD}><div style={{ fontWeight: 700 }}>{a.name} {a.kind === "PROSPECT" && <Pill text={(STAGES.find(([k]) => k === a.stage) || [0, a.stage])[1]} color={STAGE_COLOR[a.stage]} />}{a.segment && <span style={{ fontSize: 10, fontWeight: 800, color: "#8a8578", marginLeft: 4 }}>{a.segment}</span>}{a.status !== "ACTIVE" && <Pill text={a.status} color="#bbb" />}</div><div style={{ fontSize: 11, color: "#8a8578" }}>{[a.industry, a.country].filter(Boolean).join(" · ")}</div></td>
                <td style={{ ...TD, fontSize: 12 }}>{o ? o.name : <span style={{ color: "#C53030" }}>unassigned</span>}</td>
                <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(m.rev12)}{m.revGrowth !== null && <div style={{ fontSize: 10, color: m.revGrowth >= 0 ? "#2E7D5B" : "#C53030" }}>{m.revGrowth >= 0 ? "+" : ""}{Math.round(m.revGrowth * 100)}%</div>}</td>
                <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums", color: m.margin12 < 0 ? "#C53030" : "#2E7D5B", fontWeight: 700 }}>{money(m.margin12)}{m.marginPct !== null && <div style={{ fontSize: 10, color: "#8a8578", fontWeight: 400 }}>{pct(m.marginPct)}</div>}</td>
                <td style={{ ...TD, textAlign: "right" }}>{num(m.tanks12)}{m.leaseDays12 ? <div style={{ fontSize: 10, color: "#8a8578" }}>{num(m.leaseDays12)} lease days</div> : null}</td>
                <td style={TD}><Sparkline values={m.trend.map((t) => t.revenue)} color="#F09128" /></td>
                <td style={{ ...TD, fontSize: 12 }}>{m.confirmed}/{m.quotesCount}{m.lastQuote ? <div style={{ fontSize: 10, color: "#8a8578" }}>last {fmtDate(m.lastQuote)}</div> : null}</td>
                <td style={{ ...TD, fontSize: 12 }}>{m.tanksNow.length || ""}{m.tanksDemurrage ? <span style={{ color: "#C53030" }}> ({m.tanksDemurrage} dem.)</span> : ""}</td>
                <td style={{ ...TD, fontSize: 12, color: d === null || d > 30 ? "#C53030" : "#231E1E" }}>{a.last_activity_at ? `${d} d ago` : "never"}</td>
                <td style={{ ...TD, fontSize: 12, color: a.next_follow_up && a.next_follow_up < today() ? "#C53030" : "#231E1E" }}>{a.next_follow_up ? fmtDate(a.next_follow_up) : ""}</td>
              </tr>); })}
            {!rows.length && <tr><td style={TD} colSpan={10}><Empty text="No accounts match." /></td></tr>}
          </tbody>
        </table>
      </div>
      {creating && <AccountEditor account={null} people={people} customerNames={customerNames} isMgmt={isMgmt} onClose={() => setCreating(false)} onSaved={(a) => { setCreating(false); onChanged(); onOpen(a); }} />}
    </div>
  );
}
