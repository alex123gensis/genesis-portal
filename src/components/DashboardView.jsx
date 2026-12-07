// Dashboard (Inventory 126) - the landing page: tiles, what needs the customer's action (survey results, release orders),
// every active booking as a pipeline with its next step, arrivals this week, upcoming sailings on their lanes, recent activity.
// Built for Lubrizol's India flow (allocate -> survey -> release order -> collection) and shown to every account.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { DARK, ORANGE, GREEN, MUTED, LINE, BLUE, AMBER, RED, CARD, INPUT, BTN, PRIMARY, DANGER, Tile, Msg, Empty, fmtD, Pill } from "../ui.jsx";

const STEPS = [["survey", "Survey", AMBER], ["released", "Released", BLUE], ["loading", "Loading / gate-in", AMBER], ["on_water", "On water", ORANGE], ["arrived", "Arrived", GREEN], ["returned", "Returned", DARK]];
const n = (v) => Number(v) || 0;

function Pipeline({ b }) {
  // one bar per booking: tanks by step, left to right
  const total = Math.max(n(b.tanks), 1);
  const segs = [
    ["Awaiting survey", n(b.not_offered) + n(b.offered), "#d9d4c7"],
    ["Approved", n(b.approved), AMBER],
    ["Released", n(b.released), BLUE],
    ["Loading / gated in", n(b.loading) + n(b.gated_in), "#c98a2a"],
    ["On water", n(b.on_water), ORANGE],
    ["Arrived", n(b.arrived), GREEN],
    ["Returned", n(b.returned), DARK],
  ].filter((s) => s[1] > 0);
  if (!b.needs_survey) { const i = segs.findIndex((s) => s[0] === "Awaiting survey"); if (i >= 0) segs[i][0] = "Allocated"; }
  return (
    <div>
      <div style={{ display: "flex", height: 10, borderRadius: 5, overflow: "hidden", background: "#eee" }} title={segs.map((s) => `${s[0]}: ${s[1]}`).join(" · ")}>
        {segs.map((s) => <div key={s[0]} style={{ width: `${(s[1] / total) * 100}%`, background: s[2] }} />)}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", marginTop: 4, fontSize: 11, color: MUTED }}>
        {segs.map((s) => <span key={s[0]}><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: s[2], marginRight: 4 }} />{s[1]} {s[0].toLowerCase()}</span>)}
        {n(b.tanks) < n(b.tanks_required) && <span style={{ color: AMBER }}>{n(b.tanks_required) - n(b.tanks)} more to allocate</span>}
      </div>
    </div>
  );
}

export default function DashboardView({ account, onOpenJob, onGo }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [ok, setOk] = useState(null);
  const [busy, setBusy] = useState(null);
  const [rel, setRel] = useState({});        // tankId -> { no, date }
  const [sailings, setSailings] = useState([]);
  const load = useCallback(async () => { try { setD(await api("/api/dashboard")); setErr(null); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); api("/api/sailings").then((r) => setSailings((r && r.sailings) || [])).catch(() => {}); }, [load]);
  const readOnly = !!(account && account.preview);

  const act = async (tankId, action, note, date) => {
    setBusy(tankId); setErr(null); setOk(null);
    try { const r = await api("/api/dashboard", { method: "POST", body: { tankId, action, note, date } }); setOk(`${r.tank}: ${action === "APPROVE" ? "survey approved" : action === "REJECT" ? "survey rejected - Genesis will allocate a replacement" : "release order recorded"}.`); await load(); }
    catch (e) { setErr(e.message); } finally { setBusy(null); }
  };
  const reject = (t) => { const why = window.prompt(`Reason for rejecting ${t.tank} on survey:`); if (why && why.trim()) act(t.tankId, "REJECT", why.trim()); };
  const release = (t) => { const r = rel[t.tankId] || {}; if (!r.no || !r.no.trim()) { setErr(`Enter the release / collection order number for ${t.tank}.`); return; } act(t.tankId, "RELEASE", r.no.trim(), r.date || undefined); };
  const releaseAll = (list) => { const first = list.find((t) => rel[t.tankId] && rel[t.tankId].no); if (!first) { setErr("Enter the order number on the first tank, then use 'Apply to all'."); return; } const r = rel[first.tankId]; const next = { ...rel }; list.forEach((t) => { next[t.tankId] = { no: r.no, date: r.date }; }); setRel(next); };

  const lanes = useMemo(() => { const s = new Set(); ((d && d.bookings) || []).forEach((b) => { if (n(b.returned) < Math.max(n(b.tanks), 1)) s.add(`${b.pol}>${b.pod}`); }); return s; }, [d]);
  const nextSailings = useMemo(() => sailings.filter((s) => lanes.has(`${s.pol}>${s.pod}`) && s.etd && s.etd >= new Date().toISOString().slice(0, 10)).slice(0, 6), [sailings, lanes]);

  if (!d && !err) return <div style={{ color: MUTED }}>Loading your dashboard…</div>;
  const t = (d && d.tiles) || {};
  const open = ((d && d.bookings) || []).filter((b) => b.job_status !== "CANCELLED" && (n(b.returned) < Math.max(n(b.tanks), 1) || n(b.tanks) === 0));
  const byJob = (list) => { const m = {}; list.forEach((x) => { (m[x.job] = m[x.job] || []).push(x); }); return Object.entries(m); };
  const actions = n(t.awaitingSurvey) + n(t.awaitingRelease);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <div><div style={{ fontSize: 20, fontWeight: 800 }}>{account.name}</div><div style={{ fontSize: 12, color: MUTED }}>Live from the Genesis Tank App · {d && d.asOf ? new Date(d.asOf).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</div></div>
        <button style={BTN} onClick={load}>Refresh</button>
      </div>
      <Msg text={err} onClose={() => setErr(null)} />
      <Msg text={ok} ok onClose={() => setOk(null)} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 10 }}>
        <Tile label="Open bookings" value={n(t.openBookings)} color={DARK} />
        {d.needsSurvey && <Tile label="Waiting for your survey result" value={n(t.awaitingSurvey)} color={n(t.awaitingSurvey) ? RED : MUTED} sub="tanks offered at the depot" />}
        {d.needsSurvey && <Tile label="Release order needed" value={n(t.awaitingRelease)} color={n(t.awaitingRelease) ? AMBER : MUTED} sub="approved on survey" />}
        {d.needsSurvey && <Tile label="Ready for collection" value={n(t.readyForCollection)} color={BLUE} sub="released, still at the depot" />}
        <Tile label="Loading / gated in" value={n(t.loading)} color={AMBER} />
        <Tile label="On water" value={n(t.onWater)} color={ORANGE} sub={n(t.arrivingWeek) ? `${t.arrivingWeek} arriving within 7 days` : undefined} />
        <Tile label="Arrived" value={n(t.arrived)} color={GREEN} sub="at destination" />
        <Tile label="Returned (30 days)" value={n(t.returned30)} color={DARK} />
      </div>

      {d.needsSurvey && (
        <div style={{ ...CARD, borderColor: actions ? ORANGE : LINE }}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Needs your action {actions > 0 && <span style={{ background: ORANGE, color: "#fff", borderRadius: 10, padding: "1px 8px", fontSize: 12, marginLeft: 6 }}>{actions}</span>}</div>
          {!actions && <div style={{ fontSize: 13, color: MUTED }}>Nothing waiting on you right now. Tanks offered for survey and tanks approved for release will appear here.</div>}
          {d.surveys.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: RED, textTransform: "uppercase", letterSpacing: "0.04em" }}>Survey results to record</div>
              <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>These tanks are at the depot, offered for your pre-loading survey. Approve the ones that passed; reject the rest with the reason and Genesis allocates a replacement.</div>
              {byJob(d.surveys).map(([job, list]) => (
                <div key={job} style={{ border: `1px solid ${LINE}`, borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontSize: 13, marginBottom: 6 }}><b style={{ fontFamily: "monospace" }}>{job}</b> · {list[0].product || ""} · {list[0].pol} → {list[0].pod} · depot {list[0].depot}{list[0].depotOperator ? ` (${list[0].depotOperator})` : ""}</div>
                  <div style={{ display: "grid", gap: 6 }}>
                    {list.map((x) => (
                      <div key={x.tankId} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "#FBFAF7", borderRadius: 6, padding: "6px 10px" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 800 }}>{x.tank}</span>
                        <span style={{ fontSize: 12, color: MUTED }}>offered {fmtD(x.offered)}</span>
                        {!readOnly && <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                          <button style={{ ...PRIMARY, background: GREEN, padding: "6px 12px" }} disabled={busy === x.tankId} onClick={() => act(x.tankId, "APPROVE")}>Approved</button>
                          <button style={{ ...DANGER, padding: "6px 12px" }} disabled={busy === x.tankId} onClick={() => reject(x)}>Rejected…</button>
                        </span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {d.releases.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: AMBER, textTransform: "uppercase", letterSpacing: "0.04em" }}>Release / collection orders to issue</div>
              <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>Approved on survey. Enter your release / collection order number so the depot can hand the tank over to the transporter.</div>
              {byJob(d.releases).map(([job, list]) => (
                <div key={job} style={{ border: `1px solid ${LINE}`, borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontSize: 13, marginBottom: 6, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}><span><b style={{ fontFamily: "monospace" }}>{job}</b> · {list[0].product || ""} · {list[0].pol} → {list[0].pod} · depot {list[0].depot}</span>{list.length > 1 && !readOnly && <button style={{ ...BTN, padding: "3px 8px", fontSize: 11, marginLeft: "auto" }} onClick={() => releaseAll(list)}>Apply the first order number to all {list.length}</button>}</div>
                  <div style={{ display: "grid", gap: 6 }}>
                    {list.map((x) => { const r = rel[x.tankId] || {}; return (
                      <div key={x.tankId} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", background: "#FBFAF7", borderRadius: 6, padding: "6px 10px" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 800, minWidth: 110 }}>{x.tank}</span>
                        <span style={{ fontSize: 12, color: MUTED }}>approved {fmtD(x.approved)}</span>
                        {!readOnly && <>
                          <input style={{ ...INPUT, width: 200, padding: "6px 8px" }} placeholder="Release / collection order no." value={r.no || ""} onChange={(e) => setRel({ ...rel, [x.tankId]: { ...r, no: e.target.value } })} />
                          <input style={{ ...INPUT, width: 150, padding: "6px 8px" }} type="date" value={r.date || ""} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setRel({ ...rel, [x.tankId]: { ...r, date: e.target.value } })} />
                          <button style={{ ...PRIMARY, padding: "6px 12px" }} disabled={busy === x.tankId} onClick={() => release(x)}>Record</button>
                        </>}
                      </div>); })}
                  </div>
                </div>
              ))}
            </div>
          )}
          {d.collect.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 13 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: BLUE, textTransform: "uppercase", letterSpacing: "0.04em" }}>Released - ready for collection</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>{d.collect.map((x) => <span key={x.tankId} style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: "3px 10px", fontSize: 12 }}><b style={{ fontFamily: "monospace" }}>{x.tank}</b> · {x.job} · order {x.releaseNo} ({fmtD(x.released)}) · {x.depot}</span>)}</div>
            </div>
          )}
        </div>
      )}

      <div style={CARD}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Active bookings</div>
          <button style={{ ...BTN, padding: "4px 10px", fontSize: 12 }} onClick={() => onGo && onGo("shipments")}>All shipments</button>
        </div>
        {!open.length && <Empty text="No active bookings." />}
        <div style={{ display: "grid", gap: 10 }}>
          {open.map((b) => (
            <div key={b.job_number} onClick={() => onOpenJob && onOpenJob(b.job_number)} className="row" style={{ border: `1px solid ${LINE}`, borderRadius: 8, padding: "10px 12px", cursor: "pointer", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, alignItems: "center" }}>
              <div>
                <div style={{ fontFamily: "monospace", fontWeight: 800, fontSize: 14 }}>{b.job_number}</div>
                <div style={{ fontSize: 12, color: "#555" }}>{b.product || "—"}</div>
                <div style={{ fontSize: 12, color: MUTED }}>{b.pol} → {b.pod} · {n(b.tanks)}{n(b.tanks_required) > n(b.tanks) ? ` of ${b.tanks_required}` : ""} tank{n(b.tanks) === 1 ? "" : "s"}</div>
              </div>
              <Pipeline b={b} />
              <div style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: /your|needed/i.test(b.nextAction || "") ? ORANGE : DARK }}>{b.nextAction}</div>
                {b.vessel && <div style={{ color: MUTED }}>{b.vessel}{b.voyage ? ` ${b.voyage}` : ""}{b.carrier ? ` · ${b.carrier}` : ""}</div>}
                {(b.etd || b.eta) && <div style={{ color: MUTED }}>{b.etd ? `ETD ${fmtD(b.etd)}` : ""}{b.etd && b.eta ? " · " : ""}{b.eta ? `ETA ${fmtD(b.eta)}` : ""}</div>}
                {b.bl_no && <div style={{ color: MUTED }}>B/L {b.bl_no}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
        <div style={CARD}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>Arriving this week</div>
          {!d.arrivals.length && <div style={{ fontSize: 13, color: MUTED }}>No tanks due at destination in the next 7 days.</div>}
          {d.arrivals.map((x, i) => <div key={i} style={{ display: "flex", gap: 10, fontSize: 13, padding: "4px 0", borderBottom: `1px solid #f0ede6` }}><b style={{ fontFamily: "monospace" }}>{x.tank}</b><span style={{ color: MUTED }}>{x.job}</span><span style={{ marginLeft: "auto" }}>{x.pod} · ETA <b>{fmtD(x.eta)}</b></span></div>)}
        </div>
        <div style={CARD}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}><div style={{ fontWeight: 800, fontSize: 15 }}>Next sailings on your lanes</div><button style={{ ...BTN, padding: "4px 10px", fontSize: 12 }} onClick={() => onGo && onGo("sailings")}>Schedule</button></div>
          {!nextSailings.length && <div style={{ fontSize: 13, color: MUTED }}>No published sailings for your current lanes yet.</div>}
          {nextSailings.map((s) => <div key={s.id} style={{ display: "flex", gap: 10, fontSize: 13, padding: "4px 0", borderBottom: `1px solid #f0ede6`, flexWrap: "wrap" }}><b>{s.vessel}</b><span style={{ color: MUTED }}>{s.voyage}</span><span>{s.pol} → {s.pod}</span><span style={{ marginLeft: "auto" }}>ETD {fmtD(s.etd)}{s.eta ? ` · ETA ${fmtD(s.eta)}` : ""}</span>{s.gate_cutoff && <span style={{ width: "100%", fontSize: 11, color: AMBER }}>gate cut-off {new Date(s.gate_cutoff).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>}</div>)}
        </div>
        <div style={CARD}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>Recent activity</div>
          {!d.activity.length && <div style={{ fontSize: 13, color: MUTED }}>Nothing in the last 30 days.</div>}
          {d.activity.slice(0, 12).map((x, i) => <div key={i} style={{ fontSize: 12, padding: "4px 0", borderBottom: `1px solid #f0ede6` }}><span style={{ color: MUTED }}>{new Date(x.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span> · <b style={{ fontFamily: "monospace" }}>{x.tank}</b> {x.text}{x.by ? <span style={{ color: MUTED }}> · {String(x.by).replace(/^portal:/, "")}</span> : null}</div>)}
        </div>
      </div>
      <div style={{ fontSize: 11, color: MUTED }}>Tanks: a booking's tanks move from allocated → survey (India flow) → release order → collected for loading → gated in → on water → arrived → returned. Click a booking for every tank's dates and documents.</div>
    </div>
  );
}
