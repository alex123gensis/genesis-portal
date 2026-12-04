import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { fetchTankTimeline } from "../lib/tanksApi.js";
import { buildMoves, buildCycles, timelineRows } from "../lib/tankLifecycle.js";
import { tankStatusInfo } from "../lib/tankLogic.js";
import { saveWorkbook } from "../lib/saveAs.js";

const INPUT = { flex: 1, padding: "9px 11px", border: "1px solid #ccc", borderRadius: 4, fontSize: 14, fontFamily: "monospace", textTransform: "uppercase" };
const BTN = { padding: "9px 16px", border: "1px solid #231E1E", background: "#231E1E", color: "#fff", borderRadius: 4, fontWeight: 700, cursor: "pointer", fontSize: 13 };
const BTN_LIGHT = { ...BTN, background: "#fff", color: "#231E1E" };
const TYPE_COLOR = { EXPORT: "#2B6CB0", LEASE: "#6B46C1", REPO: "#DD6B20" };

const fmtWhen = (d) => d ? d.toLocaleString(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
const fmtDay = (d) => d ? d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" }) : "";

function StatusPill({ value }) {
  if (!value) return <span style={{ color: "#999" }}>(none)</span>;
  const info = tankStatusInfo(value);
  return <span style={{ background: info.color, color: "#fff", padding: "1px 7px", borderRadius: 10, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{info.label}</span>;
}

function MoveValue({ move }) {
  if (move.kind === "status") return <><StatusPill value={move.from} /> <span style={{ color: "#999" }}>→</span> <StatusPill value={move.to} /></>;
  if (move.kind === "job") return <>{move.from ? <><code>{move.from}</code> <span style={{ color: "#999" }}>→</span> </> : null}<code style={{ fontWeight: 700 }}>{move.to || "(cleared)"}</code></>;
  if (!move.from) return <b>{move.to}</b>;
  return <><span style={{ color: "#999", textDecoration: "line-through" }}>{move.from}</span> <b>{move.to}</b></>;
}

// One step = every column changed by the same save (same second, same
// user). Shown as one row with the date, and the changes beneath.
function Step({ moves }) {
  const first = moves[0];
  const status = moves.find((m) => m.kind === "status");
  return (
    <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10, padding: "8px 0", borderBottom: "1px dashed #e0ddd3" }}>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700 }}>{fmtDay(first.at)}</div>
        <div style={{ fontSize: 11, color: "#999" }}>{first.at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}{first.by ? ` · ${first.by.split("@")[0]}` : ""}</div>
      </div>
      <div style={{ fontSize: 13 }}>
        {status && <div style={{ marginBottom: 3 }}><MoveValue move={status} /></div>}
        {moves.filter((m) => m !== status).map((m) => (
          <div key={m.id} style={{ color: "#444" }}><span style={{ color: "#8a8578" }}>{m.label}:</span> <MoveValue move={m} /></div>
        ))}
      </div>
    </div>
  );
}

function Cycle({ index, cycle, isCurrent }) {
  const steps = useMemo(() => {
    const out = [];
    let last = null;
    for (const m of cycle.moves) {
      if (last && last.batch === m.batch) last.moves.push(m);
      else { last = { batch: m.batch, moves: [m] }; out.push(last); }
    }
    return out;
  }, [cycle]);
  const color = TYPE_COLOR[cycle.type] || "#8a8578";
  return (
    <div style={{ border: `1px solid ${isCurrent ? "#F09128" : "#e0ddd3"}`, borderLeft: `5px solid ${color}`, borderRadius: 6, background: "#fff", padding: "10px 14px", marginBottom: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", alignItems: "baseline", marginBottom: 6 }}>
        <span style={{ fontSize: 11, color: "#8a8578", fontWeight: 700 }}>#{index + 1}</span>
        <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 15 }}>{cycle.job || "No job"}</span>
        {cycle.type && <span style={{ background: color, color: "#fff", padding: "1px 8px", borderRadius: 10, fontSize: 11, fontWeight: 700 }}>{cycle.type}</span>}
        {cycle.customer && <span style={{ fontSize: 12 }}>{cycle.customer}</span>}
        {(cycle.pol || cycle.pod) && <span style={{ fontSize: 12, color: "#666" }}>{cycle.pol || "?"} → {cycle.pod || "?"}</span>}
        <span style={{ fontSize: 11, color: "#999", marginLeft: "auto" }}>
          {fmtDay(cycle.startedAt)}{cycle.endedAt ? ` – ${fmtDay(cycle.endedAt)}` : isCurrent ? " – now" : ""} · {cycle.moves.length} change{cycle.moves.length === 1 ? "" : "s"}
        </span>
      </div>
      {steps.map((s) => <Step key={s.batch + s.moves[0].id} moves={s.moves} />)}
    </div>
  );
}

// Tank Life Cycle: search one tank and read its whole recorded history as
// cycles (one per job), oldest first, each with the moves inside it.
// Built from the audit log, so it starts where the log started (Sep 2026);
// anything before that is in the tank's product history / remarks only.
export default function TankLifecycleView({ tanks, onSelect, initialTank }) {
  const [search, setSearch] = useState("");
  const [tankNumber, setTankNumber] = useState("");
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const suggestions = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (q.length < 3) return [];
    return tanks.filter((t) => t.tankNumber.toUpperCase().includes(q)).slice(0, 8);
  }, [search, tanks]);

  const tank = useMemo(() => tanks.find((t) => t.tankNumber.toUpperCase() === tankNumber) || null, [tanks, tankNumber]);

  const run = async (tn) => {
    const n = String(tn || search).trim().toUpperCase();
    if (!n) return;
    setTankNumber(n); setSearch(n); setLoading(true); setError(null);
    try { setRows(await fetchTankTimeline(n)); }
    catch (e) { setError(e.message || String(e)); setRows(null); }
    finally { setLoading(false); }
  };

  // Opened from another tab (Third Party "Life cycle"): run the search at once.
  useEffect(() => { if (initialTank) run(initialTank); }, [initialTank]); // eslint-disable-line react-hooks/exhaustive-deps

  const cycles = useMemo(() => rows ? buildCycles(buildMoves(rows), tank?.manualJobNumber || "") : [], [rows, tank]);
  const jobs = useMemo(() => [...new Set(cycles.map((c) => c.job).filter(Boolean))], [cycles]);

  const exportExcel = () => {
    const data = timelineRows(tankNumber, cycles);
    const ws = XLSX.utils.json_to_sheet(data.map((r) => ({ Tank: r.tank, Cycle: r.cycle, Job: r.job, Type: r.type, When: r.when, Move: r.move, From: r.from, To: r.to, By: r.by })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Life cycle");
    saveWorkbook(wb, `Tank life cycle ${tankNumber}.xlsx`);
  };

  return (
    <div>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Tank Life Cycle{tankNumber ? ` — ${tankNumber}` : ""}</div>
      <form onSubmit={(e) => { e.preventDefault(); run(); }} style={{ display: "flex", gap: 8, marginBottom: 6 }}>
        <input style={INPUT} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tank number, e.g. EFIU2541689" />
        <button type="submit" style={BTN}>Show history</button>
      </form>
      {suggestions.length > 0 && suggestions[0].tankNumber.toUpperCase() !== search.trim().toUpperCase() && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {suggestions.map((t) => (
            <button key={t.id} type="button" onClick={() => run(t.tankNumber)} style={{ padding: "4px 9px", border: "1px solid #ccc", borderRadius: 4, background: "#fff", fontFamily: "monospace", fontSize: 12, cursor: "pointer" }}>
              {t.tankNumber} <span style={{ color: "#999" }}>· {tankStatusInfo(t.status).label}</span>
            </button>
          ))}
        </div>
      )}

      {tank && (
        <div style={{ border: "1px solid #e0ddd3", borderRadius: 6, background: "#faf9f5", padding: 12, marginBottom: 14, display: "flex", flexWrap: "wrap", gap: "6px 18px", alignItems: "center", fontSize: 13 }}>
          <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 16 }}>{tank.tankNumber}</span>
          <StatusPill value={tank.status} />
          <span>Job: <code>{tank.manualJobNumber || "—"}</code></span>
          <span>Customer: {tank.customer || "—"}</span>
          <span>Depot: {tank.depot || "—"}{tank.depotOperator ? ` (${tank.depotOperator})` : ""}</span>
          <span>{tank.pol || "—"} → {tank.pod || "—"}</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            {onSelect && <button type="button" onClick={() => onSelect(tank.id)} style={{ ...BTN_LIGHT, padding: "6px 10px", fontSize: 12 }}>Open tank</button>}
            {cycles.length > 0 && <button type="button" onClick={exportExcel} style={{ ...BTN_LIGHT, padding: "6px 10px", fontSize: 12 }}>Excel</button>}
          </span>
        </div>
      )}
      {tankNumber && !tank && !loading && <div style={{ color: "#C53030", fontSize: 13, marginBottom: 10 }}>{tankNumber} is not in the active fleet (off-hired / removed, or never added). Showing its recorded history.</div>}

      {loading && <div style={{ color: "#999" }}>Loading history…</div>}
      {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 6, padding: 10, color: "#C53030" }}>{error}</div>}

      {rows && !loading && (
        <>
          {rows.length === 0 ? (
            <div style={{ textAlign: "center", color: "#999", padding: 20 }}>No recorded moves for {tankNumber}. The log records changes made in the app since it went live; moves before that are not on record.</div>
          ) : (
            <>
              <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>
                {cycles.length} cycle{cycles.length === 1 ? "" : "s"} · jobs: {jobs.length ? jobs.map((j) => <code key={j} style={{ marginRight: 6 }}>{j}</code>) : "none"} ·
                recorded from {fmtWhen(new Date(rows[0].changed_at))} — oldest first. Moves before the app went live are not on record.
              </div>
              {cycles.map((c, i) => <Cycle key={i} index={i} cycle={c} isCurrent={i === cycles.length - 1} />)}
            </>
          )}
        </>
      )}
      {!rows && !loading && !tankNumber && (
        <div style={{ color: "#999", fontSize: 13, padding: 20, textAlign: "center" }}>
          Type a tank number to see every move it has made — allocation, depot out, sailing, arrival, empty in, cleaning, repair, lease and repo cycles — grouped by job, oldest first.
        </div>
      )}
    </div>
  );
}
