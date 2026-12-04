import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fmtDate, money, num, pct, STATUSES, today } from "../lib/crmApi.js";
import { buildRows, keyOf, monthsBack, monthShort } from "../lib/crmAnalytics.js";
import { INPUT, BTN, PRIMARY, TH, TD, Card, Tile, Pill, Empty } from "../../hr/components/ui.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// CRM > Monthly report (Alex's team, 19 Nov 2026): one row per customer / agent for a month - status, lanes, tanks
// loaded, lease rental per tank per day, rental earnings, revenue / cost / profit, month-on-month change, a trend flag
// (declining / growing / lost), last contact, next follow-up, requirements, opportunities, operational challenges.
// Numbers come from the same rows as Month-wise Profitability (confirmed quotes x job tank movements); CRM fields from the
// account and its activities. Managers and Management only (CRM access). Excel export of the table + a 12-month trend sheet.
const KIND_LABEL = { CUSTOMER: "Customer", PROSPECT: "Prospect", AGENT: "Agent" };
const TREND = { LOST: ["Lost", "#C53030"], NONE: ["No volume", "#8a8578"], DECLINING: ["Declining", "#C53030"], GROWING: ["Growing", "#2E7D5B"], STEADY: ["Steady", "#1f6fb2"], NEW: ["New", "#B7791F"] };
const up = (s) => String(s || "").trim().toUpperCase();
const snippet = (s, n = 90) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

function monthMetrics(rows) {
  const m = { tanks: 0, leaseDays: 0, leaseRev: 0, revenue: 0, cost: 0, margin: 0, lanes: {} };
  rows.forEach((r) => {
    m.revenue += r.sell || 0; m.cost += r.buy || 0; m.margin += r.margin || 0;
    if (r.type === "Lease") { m.leaseDays += r.days || 0; m.leaseRev += r.sell || 0; } else m.tanks += 1;
    const lane = `${r.pol || "?"} → ${r.pod || "?"}`; m.lanes[lane] = (m.lanes[lane] || 0) + (r.type === "Lease" ? 0 : 1);
  });
  m.rentalPerDay = m.leaseDays ? m.leaseRev / m.leaseDays : null;
  m.marginPct = m.revenue ? (m.margin / m.revenue) * 100 : null;
  return m;
}
const trendOf = (acc, series) => {
  if (acc.status === "LOST") return "LOST";
  const n = series.length, cur = series[n - 1], p1 = series[n - 2] || 0, p2 = series[n - 3] || 0;
  const prevAvg = series.slice(0, n - 1).reduce((a, b) => a + b, 0) / Math.max(1, n - 1);
  if (cur === 0 && prevAvg === 0) return "NONE";
  if (cur === 0 && prevAvg > 0) return "DECLINING";
  if (prevAvg === 0 && cur > 0) return "NEW";
  if (cur < p1 && p1 < p2) return "DECLINING";
  if (cur < prevAvg * 0.6) return "DECLINING";
  if (cur > p1 && p1 > p2) return "GROWING";
  if (cur > prevAvg * 1.4) return "GROWING";
  return "STEADY";
};
const chg = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : cur ? null : 0);
const fmtChg = (v) => (v === null || v === undefined ? "new" : `${v > 0 ? "+" : ""}${Math.round(v)}%`);

export default function MonthlyReportView({ accounts, activities, quotes, podRebates, movements, people, onOpenAccount }) {
  const [month, setMonth] = useState(() => monthsBack(2)[0]);   // default: last month
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const months = useMemo(() => monthsBack(24), []);
  const rows = useMemo(() => buildRows(quotes || [], podRebates || {}, movements || {}, 24), [quotes, podRebates, movements]);
  const byKeyMonth = useMemo(() => { const m = new Map(); rows.forEach((r) => { const k = `${up(r.customer)}|${r.month}`; (m.get(k) || m.set(k, []).get(k)).push(r); }); return m; }, [rows]);
  const lastAct = useMemo(() => { const m = new Map(); (activities || []).forEach((a) => { const c = m.get(a.account_id); if (!c || a.happened_at > c.happened_at) m.set(a.account_id, a); }); return m; }, [activities]);
  const ownerName = (id) => { const p = (people || []).find((x) => x.id === id); return p ? (p.short_name || p.full_name || p.email) : ""; };
  const mi = months.indexOf(month); const prevMonth = months[mi - 1];
  const trendMonths = months.slice(Math.max(0, mi - 11), mi + 1);

  const report = useMemo(() => accounts.map((acc) => {
    const k = keyOf(acc);
    const cur = monthMetrics(byKeyMonth.get(`${k}|${month}`) || []);
    const prev = monthMetrics(byKeyMonth.get(`${k}|${prevMonth}`) || []);
    const series = trendMonths.map((m) => monthMetrics(byKeyMonth.get(`${k}|${m}`) || []));
    const tanksSeries = series.map((s) => s.tanks + (s.leaseDays ? 1 : 0));
    const la = lastAct.get(acc.id);
    return { acc, cur, prev, series, trend: trendOf(acc, tanksSeries), tanksChg: chg(cur.tanks, prev.tanks), revChg: chg(cur.revenue, prev.revenue),
      lanes: Object.entries(cur.lanes).sort((a, b) => b[1] - a[1]).map(([l]) => l), last: la, owner: ownerName(acc.owner_id) };
  }).filter((r) => (!kind || r.acc.kind === kind) && (!status || r.acc.status === status) && (!onlyActive || r.cur.revenue || r.cur.tanks || r.cur.leaseDays)
    && (!q.trim() || [r.acc.name, r.acc.quotes_name, r.acc.country, r.lanes.join(" ")].join(" ").toUpperCase().includes(q.trim().toUpperCase())))
    .sort((a, b) => b.cur.revenue - a.cur.revenue || a.acc.name.localeCompare(b.acc.name)), [accounts, byKeyMonth, month, prevMonth, trendMonths, lastAct, kind, status, q, onlyActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const tot = report.reduce((t, r) => ({ tanks: t.tanks + r.cur.tanks, leaseDays: t.leaseDays + r.cur.leaseDays, revenue: t.revenue + r.cur.revenue, cost: t.cost + r.cur.cost, margin: t.margin + r.cur.margin }), { tanks: 0, leaseDays: 0, revenue: 0, cost: 0, margin: 0 });
  const declining = report.filter((r) => r.trend === "DECLINING").length, lost = report.filter((r) => r.trend === "LOST").length;
  const noContact = report.filter((r) => !r.last || (today() > r.last.happened_at.slice(0, 10) && (new Date(today()) - new Date(r.last.happened_at)) / 864e5 > 30)).length;

  const exportXlsx = () => {
    const sheet = report.map((r) => ({
      "Customer / agent": r.acc.name, Kind: KIND_LABEL[r.acc.kind] || r.acc.kind, Status: (STATUSES.find(([k]) => k === r.acc.status) || [])[1] || r.acc.status, Owner: r.owner, Country: r.acc.country || "",
      "Lanes (POL -> POD)": r.lanes.join("; "), "Tanks loaded": r.cur.tanks, "Lease tank-days": r.cur.leaseDays,
      "Net rental / tank / day (USD)": r.cur.rentalPerDay === null ? "" : Math.round(r.cur.rentalPerDay * 100) / 100, "Rental earnings (USD)": Math.round(r.cur.leaseRev),
      "Revenue (USD)": Math.round(r.cur.revenue), "Cost (USD)": Math.round(r.cur.cost), "Profit (USD)": Math.round(r.cur.margin), "Margin %": r.cur.marginPct === null ? "" : Math.round(r.cur.marginPct),
      "Tanks prev month": r.prev.tanks, "MoM tanks": fmtChg(r.tanksChg), "MoM revenue": fmtChg(r.revChg), Trend: TREND[r.trend][0], "Lost reason": r.acc.lost_reason || "",
      "Last contact": r.last ? `${fmtDate(r.last.happened_at)} ${r.last.kind}` : "", "Discussion": r.last ? snippet(r.last.minutes || r.last.subject, 300) : "", "Next follow-up": r.acc.next_follow_up || "",
      Requirements: r.acc.requirements || "", Opportunities: r.acc.opportunities || "", "Operational challenges": r.acc.challenges || "",
    }));
    const trend = report.map((r) => Object.fromEntries([["Customer / agent", r.acc.name], ...trendMonths.map((m, i) => [monthShort(m), r.series[i].tanks + (r.series[i].leaseDays ? ` (+${r.series[i].leaseDays} lease days)` : "")])]));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet), `Report ${month}`);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trend), "Tanks by month");
    saveWorkbook(wb, `Genesis_CRM_monthly_report_${month}.xlsx`);
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select style={{ ...INPUT, width: 170 }} value={month} onChange={(e) => setMonth(e.target.value)}>{[...months].reverse().map((m) => <option key={m} value={m}>{monthShort(m)}</option>)}</select>
        <select style={{ ...INPUT, width: 150 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}s</option>)}</select>
        <select style={{ ...INPUT, width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input style={{ ...INPUT, width: 240 }} placeholder="Search name, country, lane" value={q} onChange={(e) => setQ(e.target.value)} />
        <label style={{ fontSize: 13 }}><input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /> only with volume this month</label>
        <div style={{ flex: 1 }} />
        <button style={PRIMARY} onClick={exportXlsx} disabled={!report.length}>Excel</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Tile label="Accounts in report" value={report.length} sub={`${report.filter((r) => r.cur.revenue || r.cur.tanks || r.cur.leaseDays).length} with volume in ${monthShort(month)}`} />
        <Tile label="Tanks loaded" value={tot.tanks} color="#1f6fb2" sub={tot.leaseDays ? `+ ${num(tot.leaseDays)} lease tank-days` : "exports and managed"} />
        <Tile label="Revenue" value={money(tot.revenue)} color="#2E7D5B" sub={`cost ${money(tot.cost)}`} />
        <Tile label="Profit" value={money(tot.margin)} color={tot.margin >= 0 ? "#2E7D5B" : "#C53030"} sub={tot.revenue ? `${pct(tot.margin / tot.revenue)} margin` : ""} />
        <Tile label="Declining / lost" value={`${declining} / ${lost}`} color={declining ? "#C53030" : "#8a8578"} sub="see Trend column" />
        <Tile label="No contact in 30 days" value={noContact} color={noContact ? "#B7791F" : "#8a8578"} sub="last call / meeting / visit" />
      </div>
      <Card title={`Monthly customer report - ${monthShort(month)}`} right={<span style={{ fontSize: 11, color: "#8a8578" }}>revenue, cost and profit as on Month-wise Profitability; rental = lease revenue per tank-day</span>}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 1700 }}>
            <thead><tr>
              <th style={TH}>Customer / agent</th><th style={TH}>Status</th><th style={TH}>Lanes (POL → POD)</th>
              <th style={{ ...TH, textAlign: "right" }}>Tanks</th><th style={{ ...TH, textAlign: "right" }}>Lease days</th><th style={{ ...TH, textAlign: "right" }}>Rental / tank / day</th><th style={{ ...TH, textAlign: "right" }}>Rental earnings</th>
              <th style={{ ...TH, textAlign: "right" }}>Revenue</th><th style={{ ...TH, textAlign: "right" }}>Profit</th><th style={{ ...TH, textAlign: "right" }}>Margin</th><th style={{ ...TH, textAlign: "right" }}>MoM tanks</th><th style={TH}>Trend</th>
              <th style={TH}>Last contact</th><th style={TH}>Next follow-up</th><th style={TH}>Requirements / opportunities / challenges</th>
            </tr></thead>
            <tbody>
              {report.map((r) => { const [tl, tc] = TREND[r.trend]; return (
                <tr key={r.acc.id} style={{ background: r.trend === "DECLINING" || r.trend === "LOST" ? "#FFF5F3" : undefined }}>
                  <td style={{ ...TD, whiteSpace: "nowrap" }}><a href="#" onClick={(e) => { e.preventDefault(); onOpenAccount && onOpenAccount(r.acc); }} style={{ color: "#231E1E", fontWeight: 700 }}>{r.acc.name}</a><div style={{ fontSize: 11, color: "#8a8578" }}>{KIND_LABEL[r.acc.kind] || r.acc.kind}{r.owner ? ` · ${r.owner}` : ""}{r.acc.country ? ` · ${r.acc.country}` : ""}</div></td>
                  <td style={TD}><Pill text={(STATUSES.find(([k]) => k === r.acc.status) || [])[1] || r.acc.status} color={r.acc.status === "ACTIVE" ? "#2E7D5B" : r.acc.status === "LOST" ? "#C53030" : "#8a8578"} />{r.acc.status === "LOST" && r.acc.lost_reason && <div style={{ fontSize: 11, color: "#C53030", maxWidth: 160 }}>{snippet(r.acc.lost_reason, 60)}</div>}</td>
                  <td style={{ ...TD, fontSize: 12, maxWidth: 220 }}>{r.lanes.length ? r.lanes.slice(0, 3).join("; ") + (r.lanes.length > 3 ? ` +${r.lanes.length - 3}` : "") : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right", fontWeight: 700 }}>{r.cur.tanks || <span style={{ color: "#bbb" }}>0</span>}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{r.cur.leaseDays ? num(r.cur.leaseDays) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{r.cur.rentalPerDay === null ? <span style={{ color: "#bbb" }}>-</span> : `$${r.cur.rentalPerDay.toFixed(2)}`}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{r.cur.leaseRev ? money(r.cur.leaseRev) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{r.cur.revenue ? money(r.cur.revenue) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right", color: r.cur.margin < 0 ? "#C53030" : undefined }}>{r.cur.revenue || r.cur.cost ? money(r.cur.margin) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{r.cur.marginPct === null ? <span style={{ color: "#bbb" }}>-</span> : pct(r.cur.marginPct / 100)}</td>
                  <td style={{ ...TD, textAlign: "right", color: r.tanksChg < 0 ? "#C53030" : r.tanksChg > 0 ? "#2E7D5B" : undefined }}>{r.cur.tanks || r.prev.tanks ? fmtChg(r.tanksChg) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={TD}><Pill text={tl} color={tc} /></td>
                  <td style={{ ...TD, fontSize: 12, maxWidth: 240 }}>{r.last ? <><b>{fmtDate(r.last.happened_at)}</b> {r.last.kind.toLowerCase()}<div style={{ color: "#666" }}>{snippet(r.last.minutes || r.last.subject, 110)}</div></> : <span style={{ color: "#C53030" }}>no contact recorded</span>}</td>
                  <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap", color: r.acc.next_follow_up && r.acc.next_follow_up < today() ? "#C53030" : undefined }}>{r.acc.next_follow_up ? fmtDate(r.acc.next_follow_up) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, fontSize: 12, maxWidth: 300 }}>
                    {r.acc.requirements && <div><b>Req:</b> {snippet(r.acc.requirements)}</div>}
                    {r.acc.opportunities && <div style={{ color: "#2E7D5B" }}><b>Opp:</b> {snippet(r.acc.opportunities)}</div>}
                    {r.acc.challenges && <div style={{ color: "#B7791F" }}><b>Chal:</b> {snippet(r.acc.challenges)}</div>}
                    {!r.acc.requirements && !r.acc.opportunities && !r.acc.challenges && <span style={{ color: "#bbb" }}>-</span>}
                  </td>
                </tr>); })}
              {!report.length && <tr><td style={TD} colSpan={15}><Empty text="No accounts match." /></td></tr>}
            </tbody>
            <tfoot><tr><td style={{ ...TD, fontWeight: 800 }} colSpan={3}>Total ({report.length})</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{tot.tanks}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{num(tot.leaseDays)}</td><td style={TD}></td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{money(report.reduce((s, r) => s + r.cur.leaseRev, 0))}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{money(tot.revenue)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{money(tot.margin)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{tot.revenue ? pct(tot.margin / tot.revenue) : "-"}</td><td style={TD} colSpan={5}></td></tr></tfoot>
          </table>
        </div>
        <div style={{ fontSize: 11, color: "#8a8578", marginTop: 8 }}>Trend looks at the last 12 months of tanks: Declining = two falling months in a row, or this month under 60% of the average; Lost = account status Lost. Requirements, opportunities and challenges are kept on the account (Accounts {"›"} edit).</div>
      </Card>
    </div>
  );
}
