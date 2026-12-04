import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "../supabaseClient.js";
import { totalSell, totalCost, totalPlyDays, quoteTypeLabel, isLease, isRepo, fmt } from "../lib/quoteLogic.js";
import { displayStatus } from "./QuoteList.jsx";
import { INPUT, BTN, PRIMARY, DANGER, TH, TD, Card, Tile, Pill, Empty, Field, Msg } from "../../hr/components/ui.jsx";
import ReportPreview from "./ReportPreview.jsx";
import { saveWorkbook } from "../../lib/saveAs.js";

// Lane Planner (Alex, 19 Nov 2026): "ISO tank business doesn't work leg by leg - A to B can be positive, B to A or B to C
// negative. See trips in groups (round trip, triple dip, quadra dip) to decide whether a lane is accepted."
// Lane library = every quote of the last N months grouped by POL -> POD: average sell, cost, net margin per tank, trip days
// (PLY days from the quote), margin per tank-day. Managers chain legs (loaded lanes, empty repositioning, idle days) and
// judge the chain on net margin per tank-day against the tank's own daily cost and a target. Scenarios are saved.
const SETTINGS_KEY = "lane_planner_settings";
const DEF = { tankCostPerDay: 12, targetMarginPerDay: 25, idleDaysDefault: 7, months: 24, detentionMonths: 3 };
const up = (s) => String(s || "").trim().toUpperCase();
const laneKey = (pol, pod) => `${up(pol) || "?"} → ${up(pod) || "?"}`;
const die = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };
const money = (n) => `$${fmt(Math.round(n || 0))}`;
const verdictOf = (perDay, s) => (perDay >= s.targetMarginPerDay ? ["ACCEPT", "#2E7D5B"] : perDay >= s.targetMarginPerDay * 0.5 ? ["REVIEW", "#B7791F"] : ["REJECT", "#C53030"]);

export function buildLaneLibrary(quotes, podRebates, months) {
  const since = new Date(); since.setMonth(since.getMonth() - months); const sinceIso = since.toISOString().slice(0, 10);
  const lanes = new Map();
  (quotes || []).forEach((q) => {
    if (isLease(q) || !q.pol || !q.pod) return;
    const d = String(q.updatedAt || q.createdAt || q.quoteDate || "").slice(0, 10); if (d && d < sinceIso) return;
    const k = laneKey(q.pol, q.pod); const st = displayStatus(q);
    const sell = isRepo(q) ? 0 : totalSell(q, podRebates) || 0, cost = totalCost(q) || 0, days = totalPlyDays(q) || 0;
    const L = lanes.get(k) || { key: k, pol: up(q.pol), pod: up(q.pod), n: 0, confirmed: 0, lost: 0, repo: 0, sells: [], costs: [], margins: [], days: [], customers: {}, last: "", types: {} };
    L.n += 1; if (st === "CONFIRMED") L.confirmed += 1; if (st === "LOST") L.lost += 1; if (isRepo(q)) L.repo += 1;
    (L.refs || (L.refs = [])).push({ id: q.id, quoteNumber: q.quoteNumber || "", customer: up(q.customer), status: st, sell, cost, margin: sell - cost, days, date: d, type: quoteTypeLabel(q) });
    L.sells.push(sell); L.costs.push(cost); L.margins.push(sell - cost); L.days.push(days);
    if (q.customer) L.customers[up(q.customer)] = (L.customers[up(q.customer)] || 0) + 1;
    const t = quoteTypeLabel(q); L.types[t] = (L.types[t] || 0) + 1;
    if (d > L.last) L.last = d;
    lanes.set(k, L);
  });
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  return [...lanes.values()].map((L) => {
    const loaded = L.sells.map((s, i) => ({ s, c: L.costs[i], d: L.days[i] })).filter((x) => x.s > 0);
    const sell = avg(loaded.map((x) => x.s)), cost = loaded.length ? avg(loaded.map((x) => x.c)) : avg(L.costs), days = avg((loaded.length ? loaded : L.sells.map((s, i) => ({ d: L.days[i] }))).map((x) => x.d)) || 30;
    const margin = sell - cost;
    return { ...L, sell, cost, margin, days, perDay: days ? margin / days : 0, customers: Object.entries(L.customers).sort((a, b) => b[1] - a[1]).map(([c]) => c), type: Object.entries(L.types).sort((a, b) => b[1] - a[1]).map(([t]) => t)[0] || "Export" };
  }).sort((a, b) => b.n - a.n);
}

export function chainMetrics(legs, s) {
  const revenue = legs.reduce((a, l) => a + (Number(l.sell) || 0), 0);
  const cost = legs.reduce((a, l) => a + (Number(l.cost) || 0), 0);
  const days = legs.reduce((a, l) => a + (Number(l.days) || 0) + (Number(l.idleDays) || 0), 0);
  const tankCost = days * (Number(s.tankCostPerDay) || 0);
  const margin = revenue - cost; const net = margin - tankCost;
  const perDay = days ? margin / days : 0;
  return { revenue, cost, margin, days, tankCost, net, perDay, netPerDay: days ? net / days : 0, verdict: verdictOf(perDay, s) };
}

// Detention trend (Alex, 27 Nov): "even if the rental is low, if detention on the lane has been good in the last 3 months that
// also helps the call". From the live tanks: every tank that ARRIVED on the lane in the window - how many went into demurrage
// at POD, average demurrage days and USD per tank (gross rate on the tank), and the same for the window before (trend).
export function buildDetentionTrend(tanks, months = 3) {
  const day = 86400000; const today = new Date(new Date().toDateString());
  const since = new Date(today); since.setMonth(since.getMonth() - months);
  const before = new Date(since); before.setMonth(before.getMonth() - months);
  const parse = (v) => (v ? new Date(String(v).slice(0, 10) + "T00:00:00") : null);
  const buckets = {};   // key -> { cur: [], prev: [] }   keys: "POL → POD" and "→ POD"
  (tanks || []).forEach((t) => {
    const arr = parse(t.vesselArrival || t.ataPod); if (!arr || isNaN(arr) || arr < before || arr > today) return;
    const end = parse(t.emptyInDepotDate || t.mtInDate) || today;
    const total = Math.max(0, Math.round((end - arr) / day) + 1);
    const free = Number(t.freeTimeDestination) || 0, rate = Number(t.demurrageRateDestination) || 0;
    const demDays = Math.max(0, total - free); const usd = demDays * rate;
    const rec = { demDays, usd, open: !(t.emptyInDepotDate || t.mtInDate) };
    const w = arr >= since ? "cur" : "prev";
    [laneKey(t.pol, t.pod), `→ ${up(t.pod) || "?"}`].forEach((k) => { const b = (buckets[k] ||= { cur: [], prev: [] }); b[w].push(rec); });
  });
  const summ = (a) => { const n = a.length; if (!n) return null; const inDem = a.filter((x) => x.demDays > 0).length; return { tanks: n, inDem, pct: Math.round((100 * inDem) / n), avgDays: a.reduce((s, x) => s + x.demDays, 0) / n, avgUsd: a.reduce((s, x) => s + x.usd, 0) / n, open: a.filter((x) => x.open).length }; };
  const out = {};
  Object.entries(buckets).forEach(([k, b]) => { const cur = summ(b.cur), prev = summ(b.prev); out[k] = { cur, prev, trend: cur && prev ? (cur.avgUsd > prev.avgUsd * 1.1 ? "up" : cur.avgUsd < prev.avgUsd * 0.9 ? "down" : "flat") : cur ? "new" : null }; });
  return out;
}
export const detentionFor = (det, pol, pod) => (det && (det[laneKey(pol, pod)] || det[`→ ${up(pod) || "?"}`])) || null;
const TREND = { up: ["\u2191", "#2E7D5B"], down: ["\u2193", "#C53030"], flat: ["\u2192", "#8a8578"], new: ["new", "#1f6fb2"] };
function DetCell({ d, months, days }) {
  if (!d || !d.cur) return <span style={{ color: "#bbb" }} title="no arrivals at this POD in the window">no data</span>;
  const c = d.cur; const tr = TREND[d.trend] || ["", "#8a8578"]; const perDay = days ? c.avgUsd / days : 0;
  return <span title={`${c.tanks} tank${c.tanks === 1 ? "" : "s"} arrived in the last ${months} months: ${c.inDem} went into demurrage (${c.pct}%), avg ${c.avgDays.toFixed(1)} demurrage days, avg $${fmt(Math.round(c.avgUsd))} per tank (gross) = $${perDay.toFixed(1)} per tank-day over the ${Math.round(days || 0)} PLY days of this leg${d.prev ? `; previous ${months} months: avg $${fmt(Math.round(d.prev.avgUsd))} per tank` : ""}${c.open ? `; ${c.open} still not returned` : ""}`}>
    <b>+${perDay.toFixed(1)}</b><span style={{ color: "#666", fontSize: 11 }}>/day · {c.tanks} tanks · {c.pct}% in dem · {c.avgDays.toFixed(0)}d </span><b style={{ color: tr[1] }}>{tr[0]}</b></span>;
}

// Trip query (Alex, 19 Nov): type the legs - "Nhava Sheva to Jebel Ali", then "Khorfakkan to Mundra" - each shows the net
// margin and PLY days from the quotes on that lane with the quote references; the combined block gives the round-trip
// margin, total PLY days and net rental per day; any number of legs; Excel and PDF download.
function TripQuery({ lanes, settings, onSendToChain, det }) {
  const pols = useMemo(() => [...new Set(lanes.map((L) => L.pol))].sort(), [lanes]);
  const podsFor = (pol) => [...new Set(lanes.filter((L) => L.pol === up(pol)).map((L) => L.pod))].sort();
  const [legs, setLegs] = useState([{ from: "", to: "", basis: "LATEST" }]);
  const [preview, setPreview] = useState(null);
  const find = (from, to) => { const f = up(from), t = up(to); if (!f || !t) return null; return lanes.find((L) => L.pol === f && L.pod === t) || lanes.find((L) => L.pol.includes(f) && L.pod.includes(t)) || null; };
  const resolved = legs.map((l) => {
    const L = find(l.from, l.to); if (!L) return { ...l, lane: null };
    const latest = [...(L.refs || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0] || null;
    const ref = l.basis === "LATEST" ? latest : l.basis !== "AVG" ? (L.refs || []).find((r) => r.id === l.basis) : null;
    const sell = ref ? ref.sell : L.sell, cost = ref ? ref.cost : L.cost, days = ref ? ref.days : L.days;
    const dt = detentionFor(det, L.pol, L.pod); const detUsd = dt && dt.cur ? dt.cur.avgUsd : 0;
    return { ...l, lane: L, sell, cost, margin: sell - cost, days, refs: L.refs || [], ref, det: dt, detUsd, refLabel: ref ? `${ref.quoteNumber || "(no number)"}${l.basis === "LATEST" ? " (latest)" : ""}` : `average of ${L.n}` };
  });
  const ok = resolved.filter((r) => r.lane);
  const tot = { margin: ok.reduce((a, r) => a + r.margin, 0), days: ok.reduce((a, r) => a + r.days, 0), sell: ok.reduce((a, r) => a + r.sell, 0), cost: ok.reduce((a, r) => a + r.cost, 0) };
  tot.perDay = tot.days ? tot.margin / tot.days : 0; tot.tankCost = tot.days * (Number(settings.tankCostPerDay) || 0); tot.net = tot.margin - tot.tankCost;
  tot.det = ok.reduce((a, r) => a + (r.detUsd || 0), 0); tot.marginDet = tot.margin + tot.det; tot.perDayDet = tot.days ? tot.marginDet / tot.days : 0;
  const verdict = ok.length ? verdictOf(tot.perDay, settings) : null; const verdictDet = ok.length ? verdictOf(tot.perDayDet, settings) : null;
  const detMonths = settings.detentionMonths || 3;
  const set = (i, patch) => setLegs((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const addLeg = () => setLegs((ls) => [...ls, { from: ls.length && ls[ls.length - 1].to ? ls[ls.length - 1].to : "", to: "", basis: "LATEST" }]);
  const routeText = ok.map((r, i) => (i === 0 ? `${r.lane.pol} \u2192 ${r.lane.pod}` : `\u2192 ${r.lane.pod}`)).join(" ");
  const rowsOut = () => ok.map((r, i) => ({ Leg: i + 1, From: r.lane.pol, To: r.lane.pod, "Basis (quote ref)": r.refLabel, "Quote refs on lane": r.refs.map((x) => x.quoteNumber).filter(Boolean).join(", "), "Detention / tank-day (USD)": r.days ? Number(((r.detUsd || 0) / r.days).toFixed(1)) : 0, "Detention trend": r.det && r.det.cur ? `${r.det.cur.pct}% of ${r.det.cur.tanks} tanks, ${r.det.cur.avgDays.toFixed(1)} d avg, ${r.det.trend}` : "no data", "Sell / tank (USD)": Math.round(r.sell), "Cost / tank (USD)": Math.round(r.cost), "Net margin / tank (USD)": Math.round(r.margin), "PLY days": Math.round(r.days), "Margin / day": Math.round((r.days ? r.margin / r.days : 0) * 100) / 100 }));
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    const rows = rowsOut(); rows.push({ Leg: "TOTAL", From: routeText, To: "", "Basis (quote ref)": "", "Quote refs on lane": "", "Sell / tank (USD)": Math.round(tot.sell), "Cost / tank (USD)": Math.round(tot.cost), "Net margin / tank (USD)": Math.round(tot.margin), "PLY days": Math.round(tot.days), "Margin / day": Math.round(tot.perDay * 100) / 100 });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Trip");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ok.flatMap((r, i) => r.refs.map((x) => ({ Leg: i + 1, Lane: r.lane.key, Quote: x.quoteNumber, Customer: x.customer, Status: x.status, Type: x.type, "Sell / tank": Math.round(x.sell), "Cost / tank": Math.round(x.cost), "Net margin": Math.round(x.margin), "PLY days": Math.round(x.days), Date: x.date })))), "Quote references");
    saveWorkbook(wb, "Genesis_trip_query.xlsx");
  };
  const exportPdf = () => {
    const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const cell = (t, right) => `<td style="padding:6px 8px;border-bottom:1px solid #ddd;${right ? "text-align:right" : ""}">${esc(t)}</td>`;
    const html = `<div style="font-family:Arial,sans-serif;color:#231E1E;padding:24px">
      <div style="font-size:20px;font-weight:800">Genesis Chemical Tank Containers - Trip economics</div>
      <div style="font-size:12px;color:#666;margin-bottom:14px">${esc(routeText)} · ${new Date().toLocaleDateString("en-GB")} · figures per tank from quotes (basis per leg as shown)</div>
      <table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="background:#f3f1eb">${["Leg", "From", "To", "Basis", "Quote refs", "Sell", "Cost", "Net margin", "PLY days", "$ / day"].map((h, i) => `<th style="padding:6px 8px;text-align:${i > 4 ? "right" : "left"};border-bottom:2px solid #231E1E">${h}</th>`).join("")}</tr></thead>
      <tbody>${ok.map((r, i) => `<tr>${cell(i + 1)}${cell(r.lane.pol)}${cell(r.lane.pod)}${cell(r.refLabel)}${cell(r.refs.map((x) => x.quoteNumber).filter(Boolean).join(", "))}${cell("$" + fmt(Math.round(r.sell)), 1)}${cell("$" + fmt(Math.round(r.cost)), 1)}${cell("$" + fmt(Math.round(r.margin)), 1)}${cell(Math.round(r.days), 1)}${cell((r.days ? r.margin / r.days : 0).toFixed(0), 1)}</tr>`).join("")}</tbody>
      <tfoot><tr style="font-weight:800;background:#f3f1eb">${cell("Round trip")}${cell(routeText)}${cell("")}${cell("")}${cell("")}${cell("$" + fmt(Math.round(tot.sell)), 1)}${cell("$" + fmt(Math.round(tot.cost)), 1)}${cell("$" + fmt(Math.round(tot.margin)), 1)}${cell(Math.round(tot.days), 1)}${cell(tot.perDay.toFixed(0), 1)}</tr></tfoot></table>
      <div style="margin-top:14px;font-size:13px"><b>Net rental per tank-day: $${tot.perDay.toFixed(2)}</b> over ${Math.round(tot.days)} PLY days · after tank cost ($${settings.tankCostPerDay}/day): $${fmt(Math.round(tot.net))} · verdict against target $${settings.targetMarginPerDay}/day: <b>${verdict ? verdict[0] : ""}</b></div>
    </div>`;
    setPreview({ title: `Trip economics ${routeText}`, html });
  };
  return (
    <Card title="Build a trip - leg by leg" right={<div style={{ display: "flex", gap: 6 }}><button style={BTN} onClick={addLeg}>+ Add leg</button><button style={BTN} onClick={exportXlsx} disabled={!ok.length}>Excel</button><button style={BTN} onClick={exportPdf} disabled={!ok.length}>PDF</button><button style={PRIMARY} disabled={!ok.length} onClick={() => onSendToChain(ok)}>Open in chain builder</button></div>}>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={TH}>#</th><th style={TH}>From (POL)</th><th style={TH}>To (POD)</th><th style={TH}>Basis</th><th style={{ ...TH, textAlign: "right" }}>Sell / tank</th><th style={{ ...TH, textAlign: "right" }}>Cost / tank</th><th style={{ ...TH, textAlign: "right" }}>Net margin</th><th style={{ ...TH, textAlign: "right" }}>PLY days</th><th style={{ ...TH, textAlign: "right" }}>$ / day</th><th style={TH}>Detention / tank-day (last {detMonths} mo)</th><th style={TH}>Quote references</th><th style={TH}></th></tr></thead>
          <tbody>
            {resolved.map((r, i) => (
              <tr key={i}>
                <td style={TD}>{i + 1}</td>
                <td style={TD}><select style={{ ...INPUT, padding: "5px 7px", fontSize: 13, width: 190 }} value={up(r.from)} onChange={(e) => set(i, { from: e.target.value, to: "", basis: "LATEST" })}><option value="">Choose POL</option>{pols.map((p) => <option key={p} value={p}>{p}</option>)}</select></td>
                <td style={TD}><select style={{ ...INPUT, padding: "5px 7px", fontSize: 13, width: 190 }} value={up(r.to)} disabled={!r.from} onChange={(e) => set(i, { to: e.target.value, basis: "LATEST" })}><option value="">{r.from ? `Choose POD (${podsFor(r.from).length})` : "Choose POL first"}</option>{podsFor(r.from).map((p) => <option key={p} value={p}>{p}</option>)}</select></td>
                <td style={TD}>{r.lane ? <select style={{ ...INPUT, padding: "5px 6px", fontSize: 12, width: 250 }} value={r.basis} onChange={(e) => set(i, { basis: e.target.value })}><option value="LATEST">Latest quote{r.ref && r.basis === "LATEST" ? ` - ${r.ref.quoteNumber || ""} ${r.ref.date || ""}` : ""}</option><option value="AVG">Average of {r.lane.n} quote{r.lane.n === 1 ? "" : "s"}</option>{r.refs.map((x) => <option key={x.id} value={x.id}>{x.quoteNumber || "(no number)"} · {x.customer} · {x.status.toLowerCase()} · ${fmt(Math.round(x.margin))} · {x.date}</option>)}</select> : <span style={{ fontSize: 12, color: "#8a8578" }}>{r.from ? "choose the POD" : "choose POL and POD"}</span>}</td>
                <td style={{ ...TD, textAlign: "right" }}>{r.lane ? money(r.sell) : "-"}</td>
                <td style={{ ...TD, textAlign: "right" }}>{r.lane ? money(r.cost) : "-"}</td>
                <td style={{ ...TD, textAlign: "right", fontWeight: 700, color: r.lane ? (r.margin < 0 ? "#C53030" : "#2E7D5B") : undefined }}>{r.lane ? money(r.margin) : "-"}</td>
                <td style={{ ...TD, textAlign: "right" }}>{r.lane ? Math.round(r.days) : "-"}</td>
                <td style={{ ...TD, textAlign: "right" }}>{r.lane && r.days ? (r.margin / r.days).toFixed(0) : "-"}</td>
                <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap" }}>{r.lane ? <DetCell d={r.det} months={detMonths} days={r.days} /> : "-"}</td>
                <td style={{ ...TD, fontSize: 11, color: "#666", maxWidth: 260 }}>{r.lane ? r.refs.map((x) => x.quoteNumber).filter(Boolean).slice(0, 6).join(", ") + (r.refs.length > 6 ? ` +${r.refs.length - 6}` : "") : ""}</td>
                <td style={TD}>{legs.length > 1 && <button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => setLegs((ls) => ls.filter((_, j) => j !== i))}>x</button>}</td>
              </tr>))}
          </tbody>
          {ok.length > 0 && <tfoot><tr style={{ background: "#F3F1EB" }}><td style={{ ...TD, fontWeight: 800 }} colSpan={4}>Round trip · {routeText}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{money(tot.sell)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{money(tot.cost)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800, color: tot.margin < 0 ? "#C53030" : "#2E7D5B" }}>{money(tot.margin)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{Math.round(tot.days)}</td><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{tot.perDay.toFixed(0)}</td><td style={{ ...TD, fontSize: 12 }} colSpan={2}><b>Net rental per tank-day ${tot.perDay.toFixed(2)}</b> · after tank cost {money(tot.net)} · {verdict && <Pill text={verdict[0]} color={verdict[1]} />}</td></tr><tr style={{ background: "#FFF6EC" }}><td style={{ ...TD, fontWeight: 700 }} colSpan={4}>With detention at the last {detMonths} months' rate (per tank-day, same basis as rental)</td><td style={TD} /><td style={TD} /><td style={{ ...TD, textAlign: "right", fontWeight: 800, color: "#2E7D5B" }}>{money(tot.marginDet)}</td><td style={TD} /><td style={{ ...TD, textAlign: "right", fontWeight: 800 }}>{tot.perDayDet.toFixed(0)}</td><td style={{ ...TD, fontSize: 12 }} colSpan={3}>rental ${tot.perDay.toFixed(1)} + detention ${(tot.days ? tot.det / tot.days : 0).toFixed(1)} = <b>${tot.perDayDet.toFixed(1)} / tank-day</b> · <Pill text={verdictDet[0]} color={verdictDet[1]} /> <span style={{ color: "#666" }}>(rental alone: <b style={{ color: verdict[1] }}>{verdict[0]}</b>)</span></td></tr></tfoot>}
        </table>
      </div>
      <div style={{ fontSize: 11, color: "#8a8578", marginTop: 6 }}>POL and POD lists come from the quotes (POD list = destinations quoted from that POL). Each leg uses the latest quote on the lane by default - switch to the average or a specific quote; its number is the reference on the download. PLY days as on the quote (free time both ends + vessel wait + transit + cleaning + storage). A lane not yet quoted: build it in the chain below with typed figures.</div>
      {preview && <ReportPreview title={preview.title} fileName={preview.title} html={preview.html} onClose={() => setPreview(null)} />}
    </Card>
  );
}

export default function LanePlannerView({ quotes, podRebates, user, isManager, tanks = [] }) {
  const [settings, setSettings] = useState(DEF);
  const [legs, setLegs] = useState([]);
  const [name, setName] = useState("");
  const [scenarios, setScenarios] = useState([]);
  const [compare, setCompare] = useState([]);   // scenario ids shown side by side
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("perDay");
  const [msg, setMsg] = useState("");
  const actor = user && user.email;
  const load = async () => {
    try {
      const f = die(await supabase.from("app_flags").select("value").eq("key", SETTINGS_KEY).maybeSingle());
      if (f && f.value) setSettings({ ...DEF, ...f.value });
      setScenarios(die(await supabase.from("lane_scenarios").select("*").order("updated_at", { ascending: false })) || []);
    } catch (e) { setMsg(`Run SQL 097 first: ${e.message}`); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const lanes = useMemo(() => buildLaneLibrary(quotes, podRebates, settings.months || 24), [quotes, podRebates, settings.months]);
  const det = useMemo(() => buildDetentionTrend(tanks, settings.detentionMonths || 3), [tanks, settings.detentionMonths]);
  const chainDet = legs.reduce((a, l) => { const d = l.kind === "LOADED" ? detentionFor(det, l.pol, l.pod) : null; return a + (d && d.cur ? d.cur.avgUsd : 0); }, 0);
  const shown = useMemo(() => lanes.filter((L) => !q.trim() || [L.key, ...L.customers].join(" ").includes(up(q))).sort((a, b) => (sort === "n" ? b.n - a.n : sort === "margin" ? b.margin - a.margin : sort === "last" ? (b.last || "").localeCompare(a.last || "") : b.perDay - a.perDay)), [lanes, q, sort]);
  const m = chainMetrics(legs, settings);
  const endPort = legs.length ? up(legs[legs.length - 1].pod) : "";
  const startPort = legs.length ? up(legs[0].pol) : "";
  const nextOptions = useMemo(() => (endPort ? lanes.filter((L) => L.pol === endPort).sort((a, b) => b.perDay - a.perDay).slice(0, 6) : []), [lanes, endPort]);
  const closesLoop = legs.length > 1 && endPort === startPort;

  const addLane = (L, kind = "LOADED") => setLegs((ls) => [...ls, { kind, pol: L.pol, pod: L.pod, sell: kind === "EMPTY" ? 0 : Math.round(L.sell), cost: Math.round(L.cost), days: Math.round(L.days), idleDays: settings.idleDaysDefault, source: `${L.n} quote${L.n === 1 ? "" : "s"}, ${L.confirmed} confirmed`, note: "" }]);
  const addEmpty = () => setLegs((ls) => [...ls, { kind: "EMPTY", pol: endPort || "", pod: "", sell: 0, cost: 0, days: 20, idleDays: settings.idleDaysDefault, source: "typed", note: "empty repositioning" }]);
  const setLeg = (i, patch) => setLegs((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLeg = (i) => setLegs((ls) => ls.filter((_, j) => j !== i));
  const marginalOf = (i) => { const without = chainMetrics(legs.filter((_, j) => j !== i), settings); return { perDay: m.perDay - without.perDay, net: m.net - without.net }; };

  const saveSettings = async () => { try { die(await supabase.from("app_flags").upsert({ key: SETTINGS_KEY, enabled: true, value: settings, updated_by: actor || null, updated_at: new Date().toISOString() })); setMsg("Assumptions saved for everyone."); } catch (e) { setMsg(e.message); } };
  const saveScenario = async () => {
    if (!name.trim() || !legs.length) { setMsg("Give the scenario a name and at least one leg."); return; }
    try { die(await supabase.from("lane_scenarios").insert({ name: name.trim(), legs, assumptions: settings, verdict: m.verdict[0], created_by: actor || null })); setName(""); await load(); setMsg("Scenario saved."); } catch (e) { setMsg(e.message); }
  };
  const loadScenario = (sc) => { setLegs(sc.legs || []); setName(sc.name); window.scrollTo({ top: 0 }); };
  const deleteScenario = async (sc) => { if (!window.confirm(`Delete scenario "${sc.name}"?`)) return; try { die(await supabase.from("lane_scenarios").delete().eq("id", sc.id)); await load(); } catch (e) { setMsg(e.message); } };
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map((L) => ({ Lane: L.key, Type: L.type, Quotes: L.n, Confirmed: L.confirmed, Lost: L.lost, "Avg sell / tank": Math.round(L.sell), "Avg cost / tank": Math.round(L.cost), "Net margin / tank": Math.round(L.margin), "Trip days": Math.round(L.days), "Margin / tank-day": Math.round(L.perDay * 100) / 100, "Last quoted": L.last, Customers: L.customers.slice(0, 5).join("; ") }))), "Lane library");
    if (legs.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(legs.map((l, i) => ({ Leg: i + 1, Kind: l.kind, From: l.pol, To: l.pod, Sell: l.sell, Cost: l.cost, "Trip days": l.days, "Idle days": l.idleDays, Source: l.source }))), "Chain");
    saveWorkbook(wb, "Genesis_lane_planner.xlsx");
  };

  const cmpRows = scenarios.filter((sc) => compare.includes(sc.id)).map((sc) => ({ sc, m: chainMetrics(sc.legs || [], { ...settings, ...(sc.assumptions || {}) }) }));

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Msg text={msg} onClose={() => setMsg("")} />
      <div style={{ fontSize: 12, color: "#666" }}>A tank earns on the whole trip, not one leg. Build the chain a tank would actually run (loaded leg, empty return, idle days at each end), and judge it on <b>net margin per tank-day</b> - that is what the fleet earns. Figures come from quotes of the last {settings.months} months; every number on a leg can be overridden.</div>

      <TripQuery lanes={lanes} settings={settings} det={det} onSendToChain={(ok) => { setLegs(ok.map((r) => ({ kind: r.lane.repo === r.lane.n ? "EMPTY" : "LOADED", pol: r.lane.pol, pod: r.lane.pod, sell: Math.round(r.sell), cost: Math.round(r.cost), days: Math.round(r.days), idleDays: 0, source: r.refLabel, note: "" }))); setMsg("Legs copied to the chain builder below - add idle days or an empty return there."); }} />

      <Card title="Assumptions" right={isManager && <button style={BTN} onClick={saveSettings}>Save for everyone</button>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
          <Field label="Tank cost per day (USD)" hint="ownership or lease + insurance + maintenance, per tank"><input type="number" style={INPUT} value={settings.tankCostPerDay} onChange={(e) => setSettings({ ...settings, tankCostPerDay: Number(e.target.value) })} /></Field>
          <Field label="Target margin per tank-day (USD)" hint="chain is ACCEPT at or above this; REVIEW above half of it"><input type="number" style={INPUT} value={settings.targetMarginPerDay} onChange={(e) => setSettings({ ...settings, targetMarginPerDay: Number(e.target.value) })} /></Field>
          <Field label="Idle days between legs (default)" hint="waiting at a port for the next load"><input type="number" style={INPUT} value={settings.idleDaysDefault} onChange={(e) => setSettings({ ...settings, idleDaysDefault: Number(e.target.value) })} /></Field>
          <Field label="Quotes from the last (months)"><input type="number" style={INPUT} value={settings.months} onChange={(e) => setSettings({ ...settings, months: Number(e.target.value) || 24 })} /></Field>
          <Field label="Detention trend window (months)" hint="demurrage earned at POD on tanks that arrived in this window, from Inventory"><input type="number" style={INPUT} value={settings.detentionMonths || 3} onChange={(e) => setSettings({ ...settings, detentionMonths: Number(e.target.value) || 3 })} /></Field>
        </div>
      </Card>

      <Card title={`Trip chain${legs.length ? ` - ${startPort} ${closesLoop ? "round trip" : "→ " + endPort}` : ""}`} right={<div style={{ display: "flex", gap: 6 }}><button style={BTN} onClick={addEmpty} disabled={!legs.length}>+ Empty repositioning</button><button style={BTN} onClick={() => setLegs([])} disabled={!legs.length}>Clear</button></div>}>
        {!legs.length && <Empty text="Add the first leg from the lane library below (click a lane). Then add the return or the next loaded leg - the chain is judged as one trip." />}
        {legs.length > 0 && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 12 }}>
              <Tile label="Verdict" value={m.verdict[0]} color={m.verdict[1]} sub={`margin $${m.perDay.toFixed(0)} / tank-day vs target $${settings.targetMarginPerDay}`} />
              <Tile label="Net margin (chain)" value={money(m.margin)} color={m.margin >= 0 ? "#2E7D5B" : "#C53030"} sub={`revenue ${money(m.revenue)} - cost ${money(m.cost)}`} />
              <Tile label="Days per tank" value={m.days} color="#1f6fb2" sub={`${legs.length} leg${legs.length === 1 ? "" : "s"} incl. idle`} />
              <Tile label="Tank cost for the trip" value={money(m.tankCost)} color="#8a8578" sub={`${m.days} d x $${settings.tankCostPerDay}`} />
              <Tile label="After tank cost" value={money(m.net)} color={m.net >= 0 ? "#2E7D5B" : "#C53030"} sub={`$${m.netPerDay.toFixed(0)} / tank-day`} />
              <Tile label={`+ Detention / tank-day (last ${settings.detentionMonths || 3} mo)`} value={m.days ? `$${(chainDet / m.days).toFixed(1)}` : "$0"} color={chainDet ? "#B7791F" : "#8a8578"} sub={m.days ? `rental $${m.perDay.toFixed(1)} + detention = $${((m.margin + chainDet) / m.days).toFixed(1)} / tank-day · ${verdictOf((m.margin + chainDet) / m.days, settings)[0]}` : "from tanks arrived at the loaded legs' PODs"} />
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={TH}>#</th><th style={TH}>Kind</th><th style={TH}>From</th><th style={TH}>To</th><th style={{ ...TH, textAlign: "right" }}>Sell / tank</th><th style={{ ...TH, textAlign: "right" }}>Cost / tank</th><th style={{ ...TH, textAlign: "right" }}>Margin</th><th style={{ ...TH, textAlign: "right" }}>Trip days</th><th style={{ ...TH, textAlign: "right" }}>Idle days</th><th style={{ ...TH, textAlign: "right" }}>$ / day</th><th style={{ ...TH, textAlign: "right" }}>Effect on chain</th><th style={TH}>Basis</th><th style={TH}></th></tr></thead>
                <tbody>
                  {legs.map((l, i) => { const lm = (Number(l.sell) || 0) - (Number(l.cost) || 0); const ld = (Number(l.days) || 0) + (Number(l.idleDays) || 0); const mg = marginalOf(i); return (
                    <tr key={i} style={{ background: l.kind === "EMPTY" ? "#F7F6F2" : undefined }}>
                      <td style={TD}>{i + 1}</td>
                      <td style={TD}><select style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 100 }} value={l.kind} onChange={(e) => setLeg(i, { kind: e.target.value, sell: e.target.value === "EMPTY" ? 0 : l.sell })}><option value="LOADED">Loaded</option><option value="EMPTY">Empty</option></select></td>
                      <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 130 }} value={l.pol} onChange={(e) => setLeg(i, { pol: e.target.value.toUpperCase() })} /></td>
                      <td style={TD}><input style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 130 }} value={l.pod} onChange={(e) => setLeg(i, { pod: e.target.value.toUpperCase() })} /></td>
                      <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 90, textAlign: "right" }} value={l.sell} onChange={(e) => setLeg(i, { sell: Number(e.target.value) })} /></td>
                      <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 90, textAlign: "right" }} value={l.cost} onChange={(e) => setLeg(i, { cost: Number(e.target.value) })} /></td>
                      <td style={{ ...TD, textAlign: "right", fontWeight: 700, color: lm < 0 ? "#C53030" : "#2E7D5B" }}>{money(lm)}</td>
                      <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 70, textAlign: "right" }} value={l.days} onChange={(e) => setLeg(i, { days: Number(e.target.value) })} /></td>
                      <td style={{ ...TD, textAlign: "right" }}><input type="number" style={{ ...INPUT, padding: "4px 6px", fontSize: 12, width: 70, textAlign: "right" }} value={l.idleDays} onChange={(e) => setLeg(i, { idleDays: Number(e.target.value) })} /></td>
                      <td style={{ ...TD, textAlign: "right" }}>{ld ? (lm / ld).toFixed(0) : "-"}</td>
                      <td style={{ ...TD, textAlign: "right", color: mg.net >= 0 ? "#2E7D5B" : "#C53030" }} title="change in the chain's result after tank cost if this leg is removed">{legs.length > 1 ? `${mg.net >= 0 ? "+" : ""}${money(mg.net)} / ${mg.perDay >= 0 ? "+" : ""}$${mg.perDay.toFixed(0)}/d` : "-"}</td>
                      <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>{l.source}</td>
                      <td style={TD}><button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => removeLeg(i)}>x</button></td>
                    </tr>); })}
                </tbody>
              </table>
            </div>
            {nextOptions.length > 0 && (
              <div style={{ marginTop: 10, fontSize: 12 }}>
                <b>Next from {endPort}:</b> {nextOptions.map((L) => <button key={L.key} style={{ ...BTN, padding: "3px 8px", fontSize: 12, marginLeft: 6, marginTop: 4 }} onClick={() => addLane(L)}>{L.pod} · {money(L.margin)} · {L.days.toFixed(0)} d · ${L.perDay.toFixed(0)}/d{L.pod === startPort ? " (closes the loop)" : ""}</button>)}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
              <input style={{ ...INPUT, width: 320 }} placeholder="Scenario name, e.g. JEA-NSA-JEA round trip" value={name} onChange={(e) => setName(e.target.value)} />
              <button style={PRIMARY} onClick={saveScenario}>Save scenario</button>
              <button style={BTN} onClick={exportXlsx}>Excel</button>
              <span style={{ fontSize: 11, color: "#8a8578" }}>ACCEPT = margin per tank-day at or above target; REVIEW = at least half; REJECT below. "Effect on chain" shows what removing the leg would do.</span>
            </div>
          </>
        )}
      </Card>

      {scenarios.length > 0 && (
        <Card title="Saved scenarios" right={<span style={{ fontSize: 11, color: "#8a8578" }}>tick up to three to compare</span>}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={TH}></th><th style={TH}>Scenario</th><th style={TH}>Route</th><th style={{ ...TH, textAlign: "right" }}>Margin</th><th style={{ ...TH, textAlign: "right" }}>Days</th><th style={{ ...TH, textAlign: "right" }}>$ / tank-day</th><th style={{ ...TH, textAlign: "right" }}>After tank cost</th><th style={TH}>Verdict</th><th style={TH}>By</th><th style={TH}></th></tr></thead>
              <tbody>
                {scenarios.map((sc) => { const sm = chainMetrics(sc.legs || [], { ...settings, ...(sc.assumptions || {}) }); const route = (sc.legs || []).map((l, i) => (i === 0 ? `${l.pol} → ${l.pod}` : `→ ${l.pod}`)).join(" "); return (
                  <tr key={sc.id}>
                    <td style={TD}><input type="checkbox" checked={compare.includes(sc.id)} onChange={(e) => setCompare((c) => e.target.checked ? [...c, sc.id].slice(-3) : c.filter((x) => x !== sc.id))} /></td>
                    <td style={{ ...TD, fontWeight: 700 }}><a href="#" onClick={(e) => { e.preventDefault(); loadScenario(sc); }} style={{ color: "#231E1E" }}>{sc.name}</a></td>
                    <td style={{ ...TD, fontSize: 12 }}>{route}</td>
                    <td style={{ ...TD, textAlign: "right" }}>{money(sm.margin)}</td><td style={{ ...TD, textAlign: "right" }}>{sm.days}</td><td style={{ ...TD, textAlign: "right", fontWeight: 700 }}>${sm.perDay.toFixed(0)}</td><td style={{ ...TD, textAlign: "right", color: sm.net < 0 ? "#C53030" : undefined }}>{money(sm.net)}</td>
                    <td style={TD}><Pill text={sm.verdict[0]} color={sm.verdict[1]} /></td>
                    <td style={{ ...TD, fontSize: 11, color: "#8a8578" }}>{sc.created_by || ""}</td>
                    <td style={TD}><button style={{ ...DANGER, padding: "2px 7px", fontSize: 11 }} onClick={() => deleteScenario(sc)}>x</button></td>
                  </tr>); })}
              </tbody>
            </table>
          </div>
          {cmpRows.length > 1 && (
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${cmpRows.length}, 1fr)`, gap: 12, marginTop: 12 }}>
              {cmpRows.map(({ sc, m: sm }) => (
                <div key={sc.id} style={{ border: `2px solid ${sm.verdict[1]}`, borderRadius: 8, padding: 12 }}>
                  <div style={{ fontWeight: 800 }}>{sc.name}</div>
                  <div style={{ fontSize: 12, color: "#666", marginBottom: 6 }}>{(sc.legs || []).map((l) => `${l.kind === "EMPTY" ? "(empty) " : ""}${l.pol} → ${l.pod}`).join(" · ")}</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: sm.verdict[1] }}>${sm.perDay.toFixed(0)} <span style={{ fontSize: 12, fontWeight: 400, color: "#666" }}>/ tank-day</span></div>
                  <div style={{ fontSize: 13 }}>margin {money(sm.margin)} over {sm.days} days · after tank cost {money(sm.net)} · <b style={{ color: sm.verdict[1] }}>{sm.verdict[0]}</b></div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card title={`Lane library - ${lanes.length} lanes from quotes`} right={<div style={{ display: "flex", gap: 6 }}><input style={{ ...INPUT, width: 220 }} placeholder="Search lane or customer" value={q} onChange={(e) => setQ(e.target.value)} /><select style={{ ...INPUT, width: 170 }} value={sort} onChange={(e) => setSort(e.target.value)}><option value="perDay">Margin per tank-day</option><option value="margin">Margin per tank</option><option value="n">Most quoted</option><option value="last">Last quoted</option></select><button style={BTN} onClick={exportXlsx}>Excel</button></div>}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={TH}>Lane (POL → POD)</th><th style={TH}>Type</th><th style={{ ...TH, textAlign: "right" }}>Quotes</th><th style={{ ...TH, textAlign: "right" }}>Won / lost</th><th style={{ ...TH, textAlign: "right" }}>Avg sell</th><th style={{ ...TH, textAlign: "right" }}>Avg cost</th><th style={{ ...TH, textAlign: "right" }}>Net margin / tank</th><th style={{ ...TH, textAlign: "right" }}>Trip days</th><th style={{ ...TH, textAlign: "right" }}>$ / tank-day</th><th style={TH}>Detention / tank-day ({settings.detentionMonths || 3} mo)</th><th style={TH}>Customers</th><th style={TH}>Last</th><th style={TH}></th></tr></thead>
            <tbody>
              {shown.map((L) => { const [vl, vc] = verdictOf(L.perDay, settings); return (
                <tr key={L.key} style={{ cursor: "pointer" }} onClick={() => addLane(L, L.repo === L.n ? "EMPTY" : "LOADED")} title="Click to add this leg to the chain">
                  <td style={{ ...TD, fontWeight: 700, whiteSpace: "nowrap" }}>{L.key}</td>
                  <td style={{ ...TD, fontSize: 12 }}>{L.repo === L.n ? "Repo (empty)" : L.type}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{L.n}</td>
                  <td style={{ ...TD, textAlign: "right", fontSize: 12 }}>{L.confirmed} / {L.lost}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{L.sell ? money(L.sell) : <span style={{ color: "#bbb" }}>-</span>}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{money(L.cost)}</td>
                  <td style={{ ...TD, textAlign: "right", fontWeight: 700, color: L.margin < 0 ? "#C53030" : "#2E7D5B" }}>{money(L.margin)}</td>
                  <td style={{ ...TD, textAlign: "right" }}>{L.days.toFixed(0)}</td>
                  <td style={{ ...TD, textAlign: "right" }}><Pill text={`$${L.perDay.toFixed(0)} ${vl.toLowerCase()}`} color={vc} /></td>
                  <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap" }}><DetCell d={detentionFor(det, L.pol, L.pod)} months={settings.detentionMonths || 3} days={L.days} /></td>
                  <td style={{ ...TD, fontSize: 11, color: "#666", maxWidth: 260 }}>{L.customers.slice(0, 3).join(", ")}{L.customers.length > 3 ? ` +${L.customers.length - 3}` : ""}</td>
                  <td style={{ ...TD, fontSize: 12, whiteSpace: "nowrap" }}>{L.last}</td>
                  <td style={TD}><button style={{ ...BTN, padding: "2px 8px", fontSize: 11 }} onClick={(e) => { e.stopPropagation(); addLane(L, L.repo === L.n ? "EMPTY" : "LOADED"); }}>+ leg</button></td>
                </tr>); })}
              {!shown.length && <tr><td style={TD} colSpan={12}><Empty text="No lanes match." /></td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11, color: "#8a8578", marginTop: 8 }}>Averages over the quotes on that lane (all statuses; repo quotes count as cost only). Trip days = free time at both ends + vessel wait + transit + cleaning + storage, as on the quote. A lane's own verdict is for a single leg with no return - the chain is what counts.</div>
      </Card>
    </div>
  );
}
