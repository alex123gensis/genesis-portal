import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchDepots, updateDepotStorageTerms, fetchStorageStays } from "../lib/tanksApi.js";
import { STORAGE_STATUSES, storageCalc, storageSince, storageRateText, storageIsStepped, storageInWindow, freeTimeEnds, forecastStorage, stayCost, monthWindow } from "../lib/storage.js";
import { TANK_STATUS, fmt } from "../lib/tankLogic.js";
import { saveWorkbook } from "../lib/saveAs.js";

const INPUT = { width: "100%", padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const CARD = { border: "1px solid #e0ddd3", borderRadius: 8, background: "#fff", padding: 14, marginBottom: 10 };
const BTN = (solid, color = "#231E1E") => ({ padding: "7px 11px", border: solid ? "none" : `1px solid ${color}`, borderRadius: 4, background: solid ? color : "#fff", color: solid ? "#fff" : color, fontWeight: 700, fontSize: 12, cursor: "pointer" });
const TH = { textAlign: "left", padding: "6px 8px", fontSize: 11, color: "#8a8578", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e0ddd3", whiteSpace: "nowrap" };
const TD = { padding: "6px 8px", fontSize: 13, borderBottom: "1px solid #f0ede6", verticalAlign: "top" };
const R = { ...TD, textAlign: "right", whiteSpace: "nowrap" };
const money = (n) => `$${fmt(n)}`;
const up = (s) => String(s || "").trim().toUpperCase();
const todayDate = () => new Date(new Date().toDateString());
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const thisMonth = () => isoOf(todayDate()).slice(0, 7);
const monthName = (ym) => new Date(`${ym || thisMonth()}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const ALERT_DAYS = 14;

function Kpi({ label, value, sub, color }) {
  return (
    <div style={{ flex: "1 1 150px", background: "#fff", border: "1px solid #e0ddd3", borderTop: `4px solid ${color}`, borderRadius: 8, padding: "10px 12px" }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: "#231E1E", lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 12, color: "#666", marginTop: 4, fontWeight: 600 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

// Depot Storage dashboard (rebuilt 6 Oct, Alex): one card per LOCATION,
// click it for: tanks in storage (since when, this month's cost, accrued),
// free time ending within 14 days, and a FORECAST of tanks heading to that
// location's depots (FCL waiting for Empty In, In Transit by ETA) with the
// date storage would start if nobody books them - so trade can act first.
export default function DepotStorageView({ tanks, onSelect }) {
  const [depots, setDepots] = useState([]);
  const [stays, setStays] = useState([]);
  const [staysError, setStaysError] = useState(null);
  const [pastFrom, setPastFrom] = useState("");
  const [error, setError] = useState(null);
  const [loc, setLoc] = useState(null);
  const [includeTp, setIncludeTp] = useState(true);
  const [showTerms, setShowTerms] = useState(false);
  const [month, setMonth] = useState(thisMonth());
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState({});
  const today = todayDate();
  const win = useMemo(() => monthWindow(month, today), [month]); // eslint-disable-line react-hooks/exhaustive-deps
  const monthLabel = `${monthName(month)}${month === thisMonth() ? " so far" : ""}`;

  const load = async () => { try { setDepots(await fetchDepots()); setError(null); } catch (e) { setError(e.message || String(e)); } };
  const loadStays = async () => { try { setStays(await fetchStorageStays()); setStaysError(null); } catch (e) { setStaysError(/storage_stays|schema cache|function/i.test(e.message || "") ? "Past stays need Inventory migration 068 (storage_stays function)." : (e.message || String(e))); } };
  useEffect(() => { load(); loadStays(); }, []);

  // customer-owned (managed) tanks sit in the owner's yard between jobs - never storage for Genesis
  const scope = useMemo(() => tanks.filter((t) => t.ownership !== "CUSTOMER_OWNED" && (includeTp || t.ownership !== "THIRD_PARTY")), [tanks, includeTp]);

  // --- in storage now ---
  const inStorage = useMemo(() => scope.filter((t) => STORAGE_STATUSES.includes(t.status)).map((t) => {
    const c = storageCalc(t, depots);
    const ends = freeTimeEnds(t, depots);
    return { t, c, mtd: storageInWindow(t, depots, win), location: up(t.depot) || "NO DEPOT", ends, endsIn: ends ? Math.round((ends - today) / 86400000) : null };
  }), [scope, depots, win]); // eslint-disable-line react-hooks/exhaustive-deps
  // --- forecast ---
  const forecast = useMemo(() => scope.map((t) => forecastStorage(t, depots, today)).filter(Boolean), [scope, depots]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- past (closed) stays: tanks that already left the depot ---
  const tpNumbers = useMemo(() => new Set(tanks.filter((t) => t.ownership === "THIRD_PARTY").map((t) => t.tankNumber)), [tanks]);
  const coNumbers = useMemo(() => new Set(tanks.filter((t) => t.ownership === "CUSTOMER_OWNED").map((t) => t.tankNumber)), [tanks]);
  const past = useMemo(() => {
    return stays.filter((s) => s.gateOut && !coNumbers.has(s.tankNumber) && (includeTp || !tpNumbers.has(s.tankNumber)) && (!pastFrom || s.gateOut >= pastFrom)).map((s) => {
      const c = stayCost(s, depots);
      return { s, c, mtd: stayCost(s, depots, win).cost, location: up(s.location) || "NO DEPOT" };
    });
  }, [stays, depots, includeTp, tpNumbers, coNumbers, pastFrom, win]); // eslint-disable-line react-hooks/exhaustive-deps

  const locations = useMemo(() => {
    const m = new Map();
    const get = (k) => { if (!m.has(k)) m.set(k, { loc: k, country: depots.find((d) => up(d.location) === k)?.country || "", storage: [], forecast: [], past: [] }); return m.get(k); };
    inStorage.forEach((x) => get(x.location).storage.push(x));
    forecast.forEach((f) => get(f.location).forecast.push(f));
    past.forEach((p) => get(p.location).past.push(p));
    return [...m.values()].map((L) => {
      const s = L.storage;
      L.pastCost = L.past.reduce((a, p) => a + p.c.cost, 0);
      L.pastMtd = L.past.reduce((a, p) => a + p.mtd, 0);
      L.pastNoTerms = L.past.filter((p) => !p.c.termsSet).length;
      L.tanks = s.length;
      L.billing = s.filter((x) => x.c.perDay > 0).length;
      L.perDay = s.reduce((a, x) => a + x.c.perDay, 0);
      L.current = s.reduce((a, x) => a + x.c.accrued, 0);
      L.accrued = L.current + L.pastCost;
      L.mtd = s.reduce((a, x) => a + x.mtd, 0) + L.pastMtd;
      L.noTerms = s.filter((x) => !x.c.termsSet).length;
      L.endingSoon = s.filter((x) => x.endsIn !== null && x.endsIn >= 0 && x.endsIn <= ALERT_DAYS);
      L.incoming = L.forecast.filter((f) => f.storageFrom);
      L.incomingSoon = L.incoming.filter((f) => f.daysUntil <= ALERT_DAYS);
      L.incomingPerDay = L.incoming.reduce((a, f) => a + f.rate, 0);
      return L;
    }).sort((a, b) => (b.perDay + b.incomingPerDay) - (a.perDay + a.incomingPerDay) || b.accrued - a.accrued || b.tanks - a.tanks);
  }, [inStorage, forecast, past, depots]);

  const pastCost = past.reduce((a, p) => a + p.c.cost, 0), pastMtd = past.reduce((a, p) => a + p.mtd, 0);
  const all = {
    tanks: inStorage.length, perDay: inStorage.reduce((a, x) => a + x.c.perDay, 0), current: inStorage.reduce((a, x) => a + x.c.accrued, 0),
    accrued: inStorage.reduce((a, x) => a + x.c.accrued, 0) + pastCost, pastCost, pastStays: past.length,
    mtd: inStorage.reduce((a, x) => a + x.mtd, 0) + pastMtd, ending: inStorage.filter((x) => x.endsIn !== null && x.endsIn >= 0 && x.endsIn <= ALERT_DAYS).length,
    incoming: forecast.filter((f) => f.storageFrom && f.daysUntil <= ALERT_DAYS).length, noTerms: inStorage.filter((x) => !x.c.termsSet).length,
    pastNoTerms: past.filter((p) => !p.c.termsSet).length,
  };
  const L = loc ? locations.find((x) => x.loc === loc) : null;

  const saveTerms = async (d) => {
    try { await updateDepotStorageTerms(d.id, { freeDays: draft.free ?? d.storage_free_days, rateDaily: draft.rate ?? d.storage_rate_daily, currency: "USD", notes: draft.notes ?? d.storage_notes }); setEditing(null); setDraft({}); await load(); }
    catch (e) { alert("Save failed: " + (e.message || e) + (/storage_free_days|schema cache/i.test(e.message || "") ? " — run Inventory migration 066/067." : "")); }
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const rowsLoc = locations.map((x) => ({ Location: x.loc, Country: x.country, "In storage": x.tanks, "Billing now": x.billing, "Live $/day": Math.round(x.perDay * 100) / 100, [`${monthName(month)} ($)`]: Math.round(x.mtd * 100) / 100, "Accrued current ($)": Math.round(x.current * 100) / 100, "Past stays": x.past.length, "Past stays ($)": Math.round(x.pastCost * 100) / 100, "Accrued total ($)": Math.round(x.accrued * 100) / 100, "Free time ending (14d)": x.endingSoon.length, "Incoming (forecast)": x.incoming.length, "Incoming $/day": Math.round(x.incomingPerDay * 100) / 100 }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rowsLoc), "By location");
    const src = L ? L.storage : inStorage;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(src.map(({ t, c, mtd, ends }) => ({ Location: up(t.depot), Depot: t.depotOperator || "", Tank: t.tankNumber, Status: TANK_STATUS[t.status]?.label || t.status, Owner: t.ownership === "THIRD_PARTY" ? (t.tankOwner || "3rd party") : "Genesis", Job: t.manualJobNumber || "", Customer: t.customer || "", "In storage since": storageSince(t), Days: c.days, "Free days": c.free, "Free ends": ends ? isoOf(ends) : "", "Billable days": c.billable, "Rate/day": Math.round(c.rate * 100) / 100, "Live $/day": Math.round(c.perDay * 100) / 100, [`${monthName(month)} ($)`]: Math.round(mtd * 100) / 100, "Accrued ($)": Math.round(c.accrued * 100) / 100 }))), "In storage");
    const fc = L ? L.forecast : forecast;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fc.map((f) => ({ Location: f.location, "Expected depot": f.depot?.depot_name || "(no depot in master)", Tank: f.t.tankNumber, Status: TANK_STATUS[f.t.status]?.label || f.t.status, Job: f.t.manualJobNumber || "", Customer: f.t.customer || "", "Gate-in (arrival / ETA)": f.gateIn || "", "Free days": f.free ?? "", "Storage starts": f.storageFrom || "", "Days until": f.daysUntil ?? "", "Rate/day": Math.round((f.rate || 0) * 100) / 100 }))), "Forecast");
    const ps = L ? L.past : past;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ps.map((p) => ({ Location: p.location, Depot: p.s.depotOperator || "", Tank: p.s.tankNumber, "Gate-in": p.s.gateIn, "Gate-out": p.s.gateOut, Days: p.c.days, "Free days": p.c.free, "Billable days": p.c.billable, "Cost ($)": Math.round(p.c.cost * 100) / 100, [`${monthName(month)} ($)`]: Math.round(p.mtd * 100) / 100, "Terms set": p.c.termsSet ? "yes" : "no" }))), "Past stays");
    saveWorkbook(wb, `Depot-Storage-${loc ? loc.replace(/[^A-Z0-9]+/g, "-") + "-" : ""}${isoOf(today)}.xlsx`);
  };

  const Table = ({ cols, rows }) => (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{cols.map((c) => <th key={c.k} style={{ ...TH, textAlign: c.r ? "right" : "left" }}>{c.l}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.k} style={c.r ? R : TD}>{r[c.k]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
  const tankLink = (t) => <b style={{ fontFamily: "monospace", cursor: onSelect ? "pointer" : "default" }} onClick={() => onSelect && onSelect(t.id)}>{t.tankNumber}</b>;
  const badge = (text, color) => <span style={{ background: color, color: "#fff", padding: "2px 7px", borderRadius: 10, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>{text}</span>;

  return (
    <div>
      <div style={{ background: "#FFF3D9", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <span>Depot Storage{loc ? ` — ${loc}` : " — by location"}</span>
        <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <label style={{ fontSize: 12, fontWeight: 400, color: "#666", display: "inline-flex", alignItems: "center", gap: 4 }}>Month <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} style={{ padding: "5px 6px", border: "1px solid #ccc", borderRadius: 4, fontSize: 12 }} /></label>
          <label style={{ fontSize: 12, fontWeight: 400, color: "#666" }}><input type="checkbox" checked={includeTp} onChange={(e) => setIncludeTp(e.target.checked)} /> incl. third-party</label>
          <button onClick={() => setShowTerms((s) => !s)} style={BTN(showTerms, "#6B46C1")}>Depot terms</button>
          <button onClick={exportExcel} style={BTN(false, "#2E7D5B")}>📊 Excel</button>
        </span>
      </div>
      {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 10 }}>{error}</div>}

      {showTerms && (
        <div style={{ ...CARD, background: "#faf9f5" }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Storage terms per depot</div>
          {depots.map((d) => (
            <div key={d.id} style={{ borderBottom: "1px dashed #e0ddd3", padding: "6px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span><b>{d.depot_name}</b> <span style={{ color: "#666", fontSize: 12 }}>· {d.location}{d.country ? `, ${d.country}` : ""}</span>{(d.address || d.contact) && <div style={{ fontSize: 11, color: "#8a8578", whiteSpace: "pre-line" }}>{[d.address, d.contact].filter(Boolean).join(" · ")}</div>}</span>
                <span style={{ fontSize: 12 }}>{(d.storage_rate_daily || d.storage_free_days || storageIsStepped(d)) ? <>{d.storage_free_days || 0} free · <b>{storageRateText(d)}</b>{d.storage_notes ? <span style={{ color: "#999" }}> · {d.storage_notes}</span> : null}</> : <span style={{ color: "#C9862A" }}>no terms set</span>}
                  <button onClick={() => { setEditing(d.id); setDraft({}); }} style={{ ...BTN(false), marginLeft: 8, padding: "3px 8px", fontSize: 11 }}>Edit</button></span>
              </div>
              {editing === d.id && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 2fr auto auto", gap: 8, alignItems: "end", marginTop: 8 }}>
                  <div><label style={LABEL}>Free days</label><input style={INPUT} inputMode="numeric" value={draft.free ?? (d.storage_free_days ?? 0)} onChange={(e) => setDraft({ ...draft, free: e.target.value })} /></div>
                  <div><label style={LABEL}>Rate ($/tank/day){storageIsStepped(d) ? " — stepped; saving makes it flat" : ""}</label><input style={INPUT} inputMode="decimal" value={draft.rate ?? (d.storage_rate_daily ?? 0)} onChange={(e) => setDraft({ ...draft, rate: e.target.value })} /></div>
                  <div><label style={LABEL}>Notes</label><input style={INPUT} value={draft.notes ?? (d.storage_notes || "")} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></div>
                  <button onClick={() => saveTerms(d)} style={BTN(true, "#2E7D5B")}>Save</button>
                  <button onClick={() => { setEditing(null); setDraft({}); }} style={BTN(false)}>Cancel</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!loc && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <Kpi label="Live storage per day" value={money(all.perDay)} color="#C53030" sub={`${inStorage.filter((x) => x.c.perDay > 0).length} of ${all.tanks} tanks past free days`} />
            <Kpi label={monthLabel} value={money(all.mtd)} color="#C9862A" sub={month === thisMonth() ? "current + stays that ended this month" : "tanks in storage during that month, incl. stays that have ended"} />
            <Kpi label="Accrued to date" value={money(all.accrued)} color="#8a8578" sub={`current ${money(all.current)} + past stays ${money(all.pastCost)} (${all.pastStays})`} />
            <Kpi label="Free time ending" value={all.ending} color="#F09128" sub={`within ${ALERT_DAYS} days — act now`} />
            <Kpi label="Incoming to depots" value={all.incoming} color="#2B6CB0" sub={`FCL / In Transit tanks whose storage would start within ${ALERT_DAYS} days`} />
          </div>
          {staysError && <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 4, padding: 8, color: "#8a6216", fontSize: 12, marginBottom: 10 }}>⚠ {staysError} Figures below cover tanks in storage now only.</div>}
          {(all.noTerms > 0 || all.pastNoTerms > 0) && <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 4, padding: 8, color: "#8a6216", fontSize: 12, marginBottom: 10 }}>⚠ {all.noTerms} tank{all.noTerms === 1 ? "" : "s"} at a depot with no storage terms{all.pastNoTerms ? ` (and ${all.pastNoTerms} past stay${all.pastNoTerms === 1 ? "" : "s"})` : ""} — not counted in the money above. Set them under "Depot terms".</div>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: 10 }}>
            {locations.map((x) => (
              <div key={x.loc} onClick={() => setLoc(x.loc)} style={{ ...CARD, cursor: "pointer", marginBottom: 0, borderTop: `4px solid ${x.perDay > 0 ? "#C53030" : x.endingSoon.length || x.incomingSoon.length ? "#F09128" : "#2E7D5B"}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <span style={{ fontWeight: 800, fontSize: 15 }}>{x.loc}</span>
                  <span style={{ fontSize: 11, color: "#999" }}>{x.country}</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 10px", marginTop: 8, fontSize: 12, color: "#444" }}>
                  <span>In storage</span><b style={{ textAlign: "right" }}>{x.tanks}{x.noTerms ? <span style={{ color: "#C9862A", fontWeight: 400 }}> ({x.noTerms} no terms)</span> : null}</b>
                  <span>Billing now</span><b style={{ textAlign: "right", color: x.billing ? "#C53030" : "#2E7D5B" }}>{x.billing} · {money(x.perDay)}/day</b>
                  <span>{monthName(month)}</span><b style={{ textAlign: "right" }}>{money(x.mtd)}</b>
                  <span>Accrued (current + past)</span><b style={{ textAlign: "right" }}>{money(x.accrued)}</b>
                  <span>Past stays</span><b style={{ textAlign: "right", color: "#666" }}>{x.past.length}{x.pastCost ? ` · ${money(x.pastCost)}` : ""}</b>
                  <span>Free time ending ≤{ALERT_DAYS}d</span><b style={{ textAlign: "right", color: x.endingSoon.length ? "#F09128" : "#999" }}>{x.endingSoon.length}</b>
                  <span>Incoming (FCL / transit)</span><b style={{ textAlign: "right", color: x.incomingSoon.length ? "#2B6CB0" : "#999" }}>{x.incoming.length}{x.incomingPerDay ? ` · ${money(x.incomingPerDay)}/day if unbooked` : ""}</b>
                </div>
              </div>
            ))}
          </div>
          {locations.length === 0 && <div style={{ textAlign: "center", color: "#999", padding: 20 }}>No empty tanks at depots and nothing inbound.</div>}
        </>
      )}

      {L && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
            <button onClick={() => setLoc(null)} style={BTN(false)}>← All locations</button>
            <span style={{ fontWeight: 800, fontSize: 16 }}>{L.loc}</span><span style={{ fontSize: 12, color: "#999" }}>{L.country}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <Kpi label="In storage" value={L.tanks} color="#231E1E" sub={`${L.billing} billing now`} />
            <Kpi label="Live storage per day" value={money(L.perDay)} color="#C53030" />
            <Kpi label={monthLabel} value={money(L.mtd)} color="#C9862A" />
            <Kpi label="Accrued to date" value={money(L.accrued)} color="#8a8578" sub={`current ${money(L.current)} + past ${money(L.pastCost)}`} />
            <Kpi label="Would start if unbooked" value={money(L.incomingPerDay) + "/day"} color="#2B6CB0" sub={`${L.incoming.length} tank${L.incoming.length === 1 ? "" : "s"} inbound`} />
          </div>

          {L.endingSoon.length > 0 && (
            <div style={{ ...CARD, borderLeft: "5px solid #F09128" }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>⚠ Free time ending within {ALERT_DAYS} days — book these first</div>
              <Table cols={[{ k: "tank", l: "Tank" }, { k: "depot", l: "Depot" }, { k: "since", l: "In storage since" }, { k: "ends", l: "Billing from" }, { k: "in", l: "In", r: 1 }, { k: "rate", l: "Then $/day", r: 1 }, { k: "cust", l: "Last customer / job" }]}
                rows={L.endingSoon.sort((a, b) => a.endsIn - b.endsIn).map((x) => ({ tank: tankLink(x.t), depot: x.t.depotOperator || "—", since: storageSince(x.t), ends: isoOf(x.ends), in: x.endsIn === 0 ? "today" : `${x.endsIn} d`, rate: money(x.c.rate), cust: `${x.t.customer || "—"}${x.t.manualJobNumber ? ` · ${x.t.manualJobNumber}` : ""}` }))} />
            </div>
          )}

          <div style={{ ...CARD, borderLeft: "5px solid #2B6CB0" }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>Forecast — tanks heading to {L.loc} depots ({L.forecast.length})</div>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>FCL tanks waiting for Empty In (gate-in assumed today if already arrived) and In Transit tanks by ETA. "Storage starts" = gate-in + the depot's free days: if no booking by then, the daily rate begins.</div>
            {L.forecast.length === 0 ? <div style={{ color: "#999", fontSize: 13 }}>Nothing inbound.</div> : (
              <Table cols={[{ k: "tank", l: "Tank" }, { k: "status", l: "Status" }, { k: "depot", l: "Expected depot" }, { k: "gate", l: "Gate-in (arrival / ETA)" }, { k: "starts", l: "Storage starts" }, { k: "in", l: "In", r: 1 }, { k: "rate", l: "$/day", r: 1 }, { k: "cust", l: "Customer / job" }]}
                rows={[...L.forecast].sort((a, b) => (a.daysUntil ?? 9e9) - (b.daysUntil ?? 9e9)).map((f) => ({
                  tank: tankLink(f.t), status: badge(f.isFcl ? "FCL" : "IN TRANSIT", f.isFcl ? "#F09128" : "#2B6CB0"),
                  depot: f.depot ? `${f.depot.depot_name}${f.t.returnDepotOperator ? "" : " (nearest)"}` : <span style={{ color: "#C9862A" }}>no depot in master</span>,
                  gate: f.gateIn || <span style={{ color: "#999" }}>no ETA</span>, starts: f.storageFrom || "—",
                  in: f.daysUntil == null ? "—" : f.daysUntil <= 0 ? <b style={{ color: "#C53030" }}>now</b> : `${f.daysUntil} d`, rate: f.rate ? money(f.rate) : "—",
                  cust: `${f.t.customer || "—"}${f.t.manualJobNumber ? ` · ${f.t.manualJobNumber}` : ""}`,
                }))} />
            )}
          </div>

          <div style={CARD}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>In storage now ({L.tanks})</div>
            {L.tanks === 0 ? <div style={{ color: "#999", fontSize: 13 }}>No empty tanks at {L.loc} depots.</div> : (
              <Table cols={[{ k: "tank", l: "Tank" }, { k: "status", l: "Status" }, { k: "depot", l: "Depot" }, { k: "since", l: "In storage since" }, { k: "days", l: "Days", r: 1 }, { k: "free", l: "Free", r: 1 }, { k: "live", l: "Live $/day", r: 1 }, { k: "mtd", l: `${monthName(month)}`, r: 1 }, { k: "acc", l: "Accrued", r: 1 }, { k: "cust", l: "Last customer / job" }]}
                rows={[...L.storage].sort((a, b) => b.c.accrued - a.c.accrued || b.c.days - a.c.days).map((x) => ({
                  tank: <>{tankLink(x.t)}{x.t.ownership === "THIRD_PARTY" ? <span style={{ marginLeft: 6, fontSize: 10, color: "#5B21B6", fontWeight: 700 }}>3RD PARTY</span> : null}</>,
                  status: TANK_STATUS[x.t.status]?.label || x.t.status, depot: x.t.depotOperator || "—", since: storageSince(x.t) || "—", days: x.c.days,
                  free: x.c.free ? (x.c.freeLeft ? `${x.c.freeLeft} left` : "used") : "none",
                  live: x.c.termsSet ? <b style={{ color: x.c.perDay ? "#C53030" : "#2E7D5B" }}>{money(x.c.perDay)}</b> : <span style={{ color: "#C9862A" }}>no terms</span>,
                  mtd: money(x.mtd), acc: <b>{money(x.c.accrued)}</b>, cust: `${x.t.customer || "—"}${x.t.manualJobNumber ? ` · ${x.t.manualJobNumber}` : ""}`,
                }))} />
            )}
          </div>

          <div style={{ ...CARD, borderLeft: "5px solid #8a8578" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 700 }}>Past stays — tanks that already left {L.loc} depots ({L.past.length}) · {money(L.pastCost)}</span>
              <label style={{ fontSize: 12, color: "#666" }}>Left on or after <input type="date" value={pastFrom} onChange={(e) => setPastFrom(e.target.value)} style={{ ...INPUT, width: 150, display: "inline-block", padding: "3px 6px" }} /></label>
            </div>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 8 }}>Rebuilt from the tank history (gate-in to gate-out, free days deducted, the depot's terms applied). Stays that began before the history log exists are not included.</div>
            {staysError ? <div style={{ color: "#C9862A", fontSize: 13 }}>{staysError}</div> : L.past.length === 0 ? <div style={{ color: "#999", fontSize: 13 }}>No closed stays{pastFrom ? " in this period" : ""}.</div> : (
              <Table cols={[{ k: "tank", l: "Tank" }, { k: "depot", l: "Depot" }, { k: "in", l: "Gate-in" }, { k: "out", l: "Gate-out" }, { k: "days", l: "Days", r: 1 }, { k: "free", l: "Free", r: 1 }, { k: "bill", l: "Billable", r: 1 }, { k: "cost", l: "Cost", r: 1 }, { k: "mtd", l: `${monthName(month)}`, r: 1 }]}
                rows={[...L.past].sort((a, b) => (b.s.gateOut || "").localeCompare(a.s.gateOut || "")).map((p) => {
                  const t = tanks.find((x) => x.tankNumber === p.s.tankNumber);
                  return { tank: t ? tankLink(t) : <b style={{ fontFamily: "monospace" }}>{p.s.tankNumber}</b>, depot: p.s.depotOperator || "—", in: p.s.gateIn, out: p.s.gateOut, days: p.c.days, free: p.c.free, bill: p.c.billable,
                    cost: p.c.termsSet ? <b>{money(p.c.cost)}</b> : <span style={{ color: "#C9862A" }}>no terms</span>, mtd: p.mtd ? money(p.mtd) : "—" };
                })} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
