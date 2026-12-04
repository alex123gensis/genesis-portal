import { useEffect, useMemo, useState } from "react";
import LifecycleStageView from "./LifecycleStageView.jsx";
import AllocateModal from "./AllocateModal.jsx";
import DepotAcceptanceModal from "./DepotAcceptanceModal.jsx";
import RepairModal from "./RepairModal.jsx";
import JobAdviceButton from "./JobAdviceButton.jsx";
import ReleaseRequestButton from "./ReleaseRequestButton.jsx";
import JobAllocateModal from "./JobAllocateModal.jsx";
import { updateTankFieldWithLifecycle, updateTankFields, fetchDepots, tankSurvey, fetchSurveyCustomers, fetchSurveyCountries } from "../lib/tanksApi.js";
import { confirmJobDate } from "../lib/jobDateCheck.js";
import { invoiceGate } from "../lib/invoiceGate.js";
import { idlingDays, transitDays, allocatedDays, allocatedSince, lifecycleSideEffects, depotInDate } from "../lib/tankLogic.js";
import { tankInScope, SCOPE_DENIED, portIso } from "../lib/scopeStore.js";

const CARD_STYLE = { border: "1px solid #e0ddd3", borderRadius: 6, background: "#fff", padding: 12, marginBottom: 8 };
const DATE_INPUT_STYLE = { width: "100%", padding: "8px 9px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL_STYLE = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const META_STYLE = { fontSize: 12, color: "#666", marginBottom: 8, display: "flex", gap: 12, flexWrap: "wrap" };

function IdlingBadge({ tank }) {
  const days = idlingDays(tank);
  if (days === null) return null;
  const color = days > 30 ? "#C53030" : days > 14 ? "#C9862A" : "#8a8578";
  return <span style={{ background: color, color: "#fff", padding: "2px 7px", borderRadius: 4, fontSize: 10, fontWeight: 700 }}>Idling {days} day{days === 1 ? "" : "s"}</span>;
}

// Banner across the top of an In Transit card: how many days the tank has
// been at sea since departure. Goes amber past 30 days and red past 45,
// which is roughly when a Rotterdam -> Jebel Ali box should long since have
// arrived and the Actual Date of Arrival is probably just not entered yet.
function DepartedBanner({ tank }) {
  const days = transitDays(tank);
  if (days === null) return null;
  const tone = days > 45 ? { bg: "#FDE8E8", fg: "#9B2C2C", border: "#F5B5B5" }
    : days > 30 ? { bg: "#FFF3D9", fg: "#8a6216", border: "#EBCB8B" }
    : { bg: "#DCEAF5", fg: "#2A5A85", border: "#B9D3EA" };
  const label = days === 0 ? "Departed today" : `Departed since ${days} day${days === 1 ? "" : "s"}`;
  return (
    <div style={{ background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`, borderRadius: 4, padding: "5px 9px", marginBottom: 8, fontSize: 12, fontWeight: 700, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span>🚢 {label}</span>
      <span style={{ fontWeight: 400, fontSize: 11 }}>sailed {tank.vesselSailingDate || tank.atdPol}</span>
    </div>
  );
}

// Third-party (hired) tanks look like any other on the lifecycle tabs; this
// tag says so, so nobody allocates a hired tank past its return date by mistake.
function TpBadge({ t }) {
  if (t.ownership === "CUSTOMER_OWNED") return <span style={{ marginLeft: 8, fontFamily: "inherit", fontSize: 10, fontWeight: 700, background: "#CCFBF1", color: "#0F766E", padding: "1px 6px", borderRadius: 10, verticalAlign: "middle" }} title="Customer-owned tank - freight and operations only">OWNER: {t.tankOwner || "customer"}{t.tankType ? ` · ${t.tankType}` : ""}</span>;
  if (t.ownership !== "THIRD_PARTY") return null;
  return <span style={{ marginLeft: 8, fontFamily: "inherit", fontSize: 10, fontWeight: 700, background: "#EDE9FE", color: "#5B21B6", padding: "1px 6px", borderRadius: 10, verticalAlign: "middle" }} title={t.thirdPartyReturnBy ? `Hired - return by ${t.thirdPartyReturnBy}` : "Hired third-party tank"}>3RD PARTY{t.thirdPartyReturnBy ? ` · return by ${t.thirdPartyReturnBy}` : ""}</span>;
}

// Empty Allocated: how long the tank has been waiting to leave. Blue for
// the first week, amber to 14 days, red beyond - 14 is the same threshold
// Quotes uses to flag an allocation as at risk of never executing.
function AllocatedBanner({ tank }) {
  const days = allocatedDays(tank);
  if (days === null) return null;
  const tone = days > 14 ? { bg: "#FDE8E8", fg: "#9B2C2C", border: "#F5B5B5" }
    : days > 7 ? { bg: "#FFF3D9", fg: "#8a6216", border: "#EBCB8B" }
    : { bg: "#DCEAF5", fg: "#2A5A85", border: "#B9D3EA" };
  const label = days === 0 ? "Allocated today" : `Allocated since ${days} day${days === 1 ? "" : "s"}`;
  return (
    <div style={{ background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`, borderRadius: 4, padding: "5px 9px", marginBottom: 8, fontSize: 12, fontWeight: 700, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span>📦 {label}</span>
      <span style={{ fontWeight: 400, fontSize: 11 }}>allocated on {allocatedSince(tank)}</span>
    </div>
  );
}

// Shows once at the top of a restricted tab when the signed-in user's role
// doesn't own it — fields underneath are read-only, not hidden, so people
// can still see what's going on without being able to change it.
// Grey lock on a card the signed-in user may not edit (outside their regions).
export function ScopeBadge({ t }) {
  if (tankInScope(t)) return null;
  return <span title={SCOPE_DENIED} style={{ marginLeft: 6, background: "#eee", color: "#777", padding: "1px 6px", borderRadius: 4, fontSize: 10, fontWeight: 700, verticalAlign: "middle" }}>{"\uD83D\uDD12"} other region</span>;
}

function ReadOnlyNotice({ ownerLabel }) {
  return (
    <div style={{ background: "#FFF3D9", border: "1px solid #C9862A", borderRadius: 6, padding: 10, marginBottom: 10, fontSize: 12.5, color: "#8a6216" }}>
      🔒 Read-only — this tab is owned by the {ownerLabel} team. You can view everything here, but changes need to be made by someone on {ownerLabel}.
    </div>
  );
}

// Shared sort-direction toggle for idling-based views (Depot Tanks, Empty
// Available). Defaults to oldest-first, since that's usually what needs
// attention, but the operator can flip it.
function useIdlingSort() {
  const [dir, setDir] = useState("oldest");
  const sortFn = (a, b) => dir === "oldest" ? (idlingDays(b) ?? -1) - (idlingDays(a) ?? -1) : (idlingDays(a) ?? -1) - (idlingDays(b) ?? -1);
  const toggle = (
    <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
      <button onClick={() => setDir("oldest")}
        style={{ flex: 1, padding: "7px 10px", border: "1px solid #231E1E", borderRadius: 4, fontSize: 12, fontWeight: 700, cursor: "pointer",
          background: dir === "oldest" ? "#231E1E" : "#fff", color: dir === "oldest" ? "#fff" : "#231E1E" }}>
        Oldest First
      </button>
      <button onClick={() => setDir("newest")}
        style={{ flex: 1, padding: "7px 10px", border: "1px solid #231E1E", borderRadius: 4, fontSize: 12, fontWeight: 700, cursor: "pointer",
          background: dir === "newest" ? "#231E1E" : "#fff", color: dir === "newest" ? "#fff" : "#231E1E" }}>
        Newest First
      </button>
    </div>
  );
  return { sortFn, toggle };
}

// Holds the date locally until the operator explicitly saves it — picking
// a date no longer commits it immediately, since some of these fields
// trigger an automatic status change the moment they're saved, and people
// wanted a chance to double-check before that happens.
function DateField({ label, value, onChange, saved, disabled }) {
  const [draft, setDraft] = useState(value || "");
  useEffect(() => { setDraft(value || ""); }, [value]);

  const dirty = draft !== (value || "");

  return (
    <div style={{ marginBottom: 8 }}>
      <label style={LABEL_STYLE}>{label} {saved && <span style={{ color: "#2E7D5B", fontWeight: 700, textTransform: "none", letterSpacing: 0 }}>✓ Saved</span>}</label>
      <div style={{ display: "flex", gap: 6 }}>
        <input type="date" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={disabled} style={{ ...DATE_INPUT_STYLE, flex: 1 }} />
        <button onClick={() => onChange(draft)} disabled={disabled || !dirty}
          style={{ flex: "none", padding: "0 12px", border: "none", borderRadius: 4, fontWeight: 700, fontSize: 12, cursor: (disabled || !dirty) ? "default" : "pointer",
            background: (disabled || !dirty) ? "#e0ddd3" : "#231E1E", color: (disabled || !dirty) ? "#999" : "#fff" }}>
          Save
        </button>
      </div>
    </div>
  );
}

// One shared "set a field with lifecycle automation, then refresh" handler,
// so every stage's date inputs behave identically to how they did in the
// original app. Also tracks which tank+field was just saved, so that one
// field can show a brief "✓ Saved" confirmation.
function useFieldSetter(onChanged) {
  const [savedKey, setSavedKey] = useState(null);
  const set = async (tank, field, value) => {
    if (!tankInScope(tank)) { alert(SCOPE_DENIED); return; }
    if (!confirmJobDate(tank, field, value)) return;
    await updateTankFieldWithLifecycle(tank, field, value);
    await onChanged();
    const key = `${tank.id}-${field}`;
    setSavedKey(key);
    setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 1800);
  };
  const isSaved = (tank, field) => savedKey === `${tank.id}-${field}`;
  return { set, isSaved };
}

// Bulk Actual Date of Arrival (Alex, 12 Oct): a job's tanks arrive on the
// same vessel, so one date for the whole group. Each tank goes through the
// same lifecycle write as the single field (-> FCL), one after another, and
// the panel reports what moved.
function BulkArrival({ tanks, onChanged }) {
  const [date, setDate] = useState("");
  const [includeDated, setIncludeDated] = useState(false);
  const [selected, setSelected] = useState(null); // null = all eligible
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const eligible = tanks.filter((t) => includeDated || !t.vesselArrival);
  const chosen = eligible.filter((t) => !selected || selected.has(t.id));
  const toggle = (id) => setSelected((cur) => { const n = new Set(cur || eligible.map((t) => t.id)); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const apply = async () => {
    if (!date || !chosen.length) return;
    if (!window.confirm(`Set Actual Date of Arrival ${date} on ${chosen.length} tank${chosen.length === 1 ? "" : "s"}? They move to FCL.`)) return;
    setBusy(true);
    let ok = 0; const failed = [];
    for (const t of chosen) {
      try { await updateTankFieldWithLifecycle(t, "vesselArrival", date); ok++; }
      catch (e) { failed.push(`${t.tankNumber}: ${e.message || e}`); }
    }
    await onChanged();
    setDone({ ok, failed });
    setBusy(false);
  };
  return (
    <div style={{ background: "#DCEAF5", border: "1px solid #2B6CB0", borderRadius: 6, padding: 10, marginBottom: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Arrival for the whole group</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13 }} />
        <label style={{ fontSize: 12, color: "#444" }}><input type="checkbox" checked={includeDated} onChange={(e) => { setIncludeDated(e.target.checked); setSelected(null); }} /> include tanks that already have an arrival date</label>
        <button onClick={apply} disabled={busy || !date || !chosen.length} style={{ padding: "7px 12px", border: "none", borderRadius: 4, background: date && chosen.length ? "#2B6CB0" : "#e0ddd3", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          {busy ? "Saving…" : `Apply to ${chosen.length} of ${eligible.length} tank${eligible.length === 1 ? "" : "s"} → FCL`}
        </button>
      </div>
      {eligible.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {eligible.map((t) => { const on = !selected || selected.has(t.id); return (
            <label key={t.id} style={{ fontSize: 11, fontFamily: "monospace", background: on ? "#fff" : "#eef2f6", border: `1px solid ${on ? "#2B6CB0" : "#ccc"}`, borderRadius: 4, padding: "2px 6px", cursor: "pointer", color: on ? "#231E1E" : "#999" }}>
              <input type="checkbox" checked={on} onChange={() => toggle(t.id)} style={{ marginRight: 4 }} />{t.tankNumber}{t.vesselArrival ? ` (${t.vesselArrival})` : ""}
            </label>
          ); })}
        </div>
      )}
      {eligible.length === 0 && <div style={{ fontSize: 12, color: "#666", marginTop: 6 }}>Every tank here already has an arrival date.</div>}
      {done && <div style={{ fontSize: 12, marginTop: 6, color: done.failed.length ? "#C53030" : "#2E7D5B" }}>{done.ok} tank{done.ok === 1 ? "" : "s"} moved to FCL.{done.failed.length ? ` Failed: ${done.failed.join("; ")}` : ""}</div>}
    </div>
  );
}

// ETA at POD for a whole job (Alex, 28 Oct: "the imports team at POD can gear
// up"). Plain date write (eta_pod) - no lifecycle side effects.
function BulkEtaPod({ tanks, onChanged }) {
  const [date, setDate] = useState("");
  const [selected, setSelected] = useState(null); // null = all
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const chosen = tanks.filter((t) => !selected || selected.has(t.id));
  const toggle = (id) => setSelected((cur) => { const n = new Set(cur || tanks.map((t) => t.id)); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const apply = async () => {
    if (!date || !chosen.length) return;
    setBusy(true);
    let ok = 0; const failed = [];
    for (const t of chosen) {
      try { await updateTankFields(t.id, { etaPod: date }); ok++; }
      catch (e) { failed.push(`${t.tankNumber}: ${e.message || e}`); }
    }
    await onChanged();
    setDone({ ok, failed });
    setBusy(false);
  };
  const current = [...new Set(tanks.map((t) => t.etaPod).filter(Boolean))];
  return (
    <div style={{ background: "#FFF4E5", border: "1px solid #F09128", borderRadius: 6, padding: 10, marginBottom: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 2 }}>Vessel ETA at POD for the whole group</div>
      <div style={{ fontSize: 11, color: "#666", marginBottom: 6 }}>Tells the imports team at {tanks[0] && tanks[0].pod ? tanks[0].pod : "the POD"} when to expect these tanks.{current.length ? ` Currently: ${current.join(", ")}` : " No ETA set yet."}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13 }} />
        <button onClick={apply} disabled={busy || !date || !chosen.length} style={{ padding: "7px 12px", border: "none", borderRadius: 4, background: date && chosen.length ? "#F09128" : "#e0ddd3", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          {busy ? "Saving\u2026" : `Set ETA on ${chosen.length} of ${tanks.length} tank${tanks.length === 1 ? "" : "s"}`}
        </button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
        {tanks.map((t) => { const on = !selected || selected.has(t.id); return (
          <label key={t.id} style={{ fontSize: 11, fontFamily: "monospace", background: on ? "#fff" : "#f3efe6", border: `1px solid ${on ? "#F09128" : "#ccc"}`, borderRadius: 4, padding: "2px 6px", cursor: "pointer", color: on ? "#231E1E" : "#999" }}>
            <input type="checkbox" checked={on} onChange={() => toggle(t.id)} style={{ marginRight: 4 }} />{t.tankNumber}{t.etaPod ? ` (${t.etaPod})` : ""}
          </label>
        ); })}
      </div>
      {done && <div style={{ fontSize: 12, marginTop: 6, color: done.failed.length ? "#C53030" : "#2E7D5B" }}>ETA at POD set on {done.ok} tank{done.ok === 1 ? "" : "s"}.{done.failed.length ? ` Failed: ${done.failed.join("; ")}` : ""}</div>}
    </div>
  );
}

// Invoice check before a sailing date is saved (Alex, 6 Nov): Quotes holds one
// invoice record per job (migration 044). No record -> the user is sent to the
// Quotes app to upload it (deep link opens the job's BL) and may proceed only
// after confirming; a record -> its details are shown and the save goes on.
// Actual Sailing Date for a whole job (Alex, 4 Nov: "unable to set bulk actual
// sailing date"). Same lifecycle write as the per-tank field -> IN TRANSIT.
function BulkSailing({ tanks, onChanged }) {
  const [date, setDate] = useState("");
  const [includeDated, setIncludeDated] = useState(false);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const eligible = tanks.filter((t) => includeDated || !t.vesselSailingDate);
  const chosen = eligible.filter((t) => !selected || selected.has(t.id));
  const toggle = (id) => setSelected((cur) => { const n = new Set(cur || eligible.map((t) => t.id)); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const apply = async () => {
    if (!date || !chosen.length) return;
    if (!window.confirm(`Set Actual Sailing Date ${date} on ${chosen.length} tank${chosen.length === 1 ? "" : "s"}? They move to In Transit.`)) return;
    const jobsHere = [...new Set(chosen.map((t) => t.manualJobNumber).filter(Boolean))];
    for (const j of jobsHere) { if (!(await invoiceGate(j, date))) return; }
    setBusy(true);
    let ok = 0; const failed = [];
    for (const t of chosen) {
      try { await updateTankFieldWithLifecycle(t, "vesselSailingDate", date); ok++; }
      catch (e) { failed.push(`${t.tankNumber}: ${e.message || e}`); }
    }
    await onChanged();
    setDone({ ok, failed });
    setBusy(false);
  };
  return (
    <div style={{ background: "#DCEAF5", border: "1px solid #2B6CB0", borderRadius: 6, padding: 10, marginBottom: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Actual Sailing Date for the whole group</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ padding: "7px 8px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13 }} />
        <label style={{ fontSize: 12, color: "#444" }}><input type="checkbox" checked={includeDated} onChange={(e) => { setIncludeDated(e.target.checked); setSelected(null); }} /> include tanks that already have a sailing date</label>
        <button onClick={apply} disabled={busy || !date || !chosen.length} style={{ padding: "7px 12px", border: "none", borderRadius: 4, background: date && chosen.length ? "#2B6CB0" : "#e0ddd3", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          {busy ? "Saving\u2026" : `Sail ${chosen.length} of ${eligible.length} tank${eligible.length === 1 ? "" : "s"} \u2192 In Transit`}
        </button>
      </div>
      {eligible.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {eligible.map((t) => { const on = !selected || selected.has(t.id); return (
            <label key={t.id} style={{ fontSize: 11, fontFamily: "monospace", background: on ? "#fff" : "#eef2f6", border: `1px solid ${on ? "#2B6CB0" : "#ccc"}`, borderRadius: 4, padding: "2px 6px", cursor: "pointer", color: on ? "#231E1E" : "#999" }}>
              <input type="checkbox" checked={on} onChange={() => toggle(t.id)} style={{ marginRight: 4 }} />{t.tankNumber}{t.vesselSailingDate ? ` (${t.vesselSailingDate})` : ""}
            </label>
          ); })}
        </div>
      )}
      {eligible.length === 0 && <div style={{ fontSize: 12, color: "#666", marginTop: 6 }}>Every tank here already has a sailing date.</div>}
      {done && <div style={{ fontSize: 12, marginTop: 6, color: done.failed.length ? "#C53030" : "#2E7D5B" }}>{done.ok} tank{done.ok === 1 ? "" : "s"} moved to In Transit.{done.failed.length ? ` Failed: ${done.failed.join("; ")}` : ""}</div>}
    </div>
  );
}

export function ArrivalStage({ tanks, onChanged, canEdit }) {
  const { set, isSaved } = useFieldSetter(onChanged);
  const arrivals = tanks
    .filter((t) => t.status === "IN TRANSIT" && (t.vesselSailingDate || t.atdPol))
    .map((t) => ({ ...t, _departed: t.vesselSailingDate || t.atdPol }));
  return (
    <>
      <div style={{ background: "#DCEAF5", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>🚢 In Transit ({arrivals.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Enter the Actual Date of Arrival to move a tank to FCL automatically.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Operations" />}
      <LifecycleStageView
        tanks={arrivals}
        subGroupByOperator={false}
        groupKeyFor={(t, mode) => mode === "location" ? (t.pod || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        groupActions={(key, tanksHere) => canEdit && tanksHere.length > 1 ? <div key={key}><BulkEtaPod tanks={tanksHere} onChanged={onChanged} /><BulkArrival tanks={tanksHere} onChanged={onChanged} /></div> : null}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <DepartedBanner tank={t} />
            <div style={{ fontWeight: 700, fontFamily: "monospace", marginBottom: 4 }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></div>
            <div style={META_STYLE}><span>Job: {t.manualJobNumber || "—"}</span><span>Departed: {t._departed}</span><span>To: {t.pod || "—"}</span><span style={{ color: t.etaPod ? "#B7791F" : "#C53030", fontWeight: 700 }}>ETA at POD: {t.etaPod || "not set"}</span></div>
            <DateField label={`Vessel ETA at POD${t.pod ? ` (${t.pod})` : ""}`} value={t.etaPod} onChange={(v) => set(t, "etaPod", v)} saved={isSaved(t, "etaPod")} disabled={!canEdit} />
            <DateField label="Actual Date of Arrival" value={t.vesselArrival} onChange={(v) => set(t, "vesselArrival", v)} saved={isSaved(t, "vesselArrival")} disabled={!canEdit} />
          </div>
        )}
      />
    </>
  );
}

export function FclStage({ tanks, onChanged, canEdit }) {
  const { set, isSaved } = useFieldSetter(onChanged);
  const [letterTank, setLetterTank] = useState(null);
  const [depots, setDepots] = useState([]);
  useEffect(() => { fetchDepots().then(setDepots).catch(() => {}); }, []);
  // Depots at the tank's discharge port first; all depots as a fallback.
  const depotChoices = (t) => {
    const pod = (t.pod || "").trim().toUpperCase();
    const at = depots.filter((d) => (d.location || "").toUpperCase() === pod);
    return at.length ? at : depots;
  };
  const setReturnDepot = async (t, id) => {
    const d = depots.find((x) => x.id === id);
    await updateTankFields(t.id, { returnDepot: d ? d.location : "", returnDepotOperator: d ? d.depot_name : "" });
    await onChanged();
  };
  const fcl = tanks
    .filter((t) => t.status === "FCL" || t.status === "FCL LONG ON DEMURRAGE")
    .map((t) => ({ ...t, _arrived: t.vesselArrival || t.ataPod }));
  return (
    <>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>FCL ({fcl.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Enter Empty In Date to move a tank to Depot Tanks automatically. Includes tanks flagged "FCL Long on Demurrage" — same stage, just idling longer than usual.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Inventory" />}
      <LifecycleStageView
        tanks={fcl}
        subGroupByOperator={false}
        groupActions={(key, tanksHere, mode) => mode === "job" && key !== "Unassigned" && canEdit ? (
          <button onClick={() => setLetterTank(tanksHere)}
            style={{ width: "100%", padding: 8, marginBottom: 10, border: "1px solid #F09128", color: "#F09128", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
            📄 Bulk Acceptance — letters to Customer / Depot for all {tanksHere.length} tank{tanksHere.length === 1 ? "" : "s"} on this job
          </button>
        ) : null}
        groupKeyFor={(t, mode) => mode === "location" ? (t.pod || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <span style={{ fontWeight: 700, fontFamily: "monospace" }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></span>
              {t.status === "FCL LONG ON DEMURRAGE" && (
                <span style={{ background: "#C53030", color: "#fff", padding: "2px 7px", borderRadius: 4, fontSize: 10, fontWeight: 700 }}>LONG ON DEMURRAGE</span>
              )}
            </div>
            <div style={META_STYLE}><span>Job: {t.manualJobNumber || "—"}</span><span>Arrived: {t._arrived || "—"}</span><span>At: {t.pod || "—"}</span></div>
            <div style={{ marginBottom: 6 }}>
              <label style={LABEL_STYLE}>Return Depot (where the empty tank gates in) <span style={{ color: "#C53030" }}>*</span></label>
              <select value={(depots.find((d) => d.depot_name === t.returnDepotOperator && (d.location || "").toUpperCase() === (t.returnDepot || "").toUpperCase()) || {}).id || ""}
                onChange={(e) => setReturnDepot(t, e.target.value)} disabled={!canEdit} style={DATE_INPUT_STYLE}>
                <option value="">— select depot —</option>
                {depotChoices(t).map((d) => <option key={d.id} value={d.id}>{d.depot_name} ({d.location})</option>)}
              </select>
              {!t.returnDepotOperator && <div style={{ fontSize: 11, color: "#C9862A", marginTop: 3 }}>Choose the return depot before entering Empty In Date — otherwise the tank keeps its origin depot.</div>}
            </div>
            <button onClick={() => setLetterTank(t)} disabled={!canEdit}
              style={{ width: "100%", padding: 8, marginBottom: 8, border: "1px solid #F09128", color: canEdit ? "#F09128" : "#aaa", background: "#fff", borderRadius: 4, cursor: canEdit ? "pointer" : "not-allowed", fontSize: 12, fontWeight: 700 }}>
              📄 {t.returnDepotOperator ? "Re-issue" : "Issue"} Depot Letters (Customer / Depot)
            </button>
            <DateField label="Empty In Date" value={t.emptyInDepotDate} onChange={(v) => set(t, "emptyInDepotDate", v)} saved={isSaved(t, "emptyInDepotDate")} disabled={!canEdit || !t.returnDepotOperator} />
          </div>
        )}
      />
      {letterTank && <DepotAcceptanceModal tank={Array.isArray(letterTank) ? letterTank[0] : letterTank} tanks={Array.isArray(letterTank) ? letterTank : null} onClose={() => setLetterTank(null)} onChanged={onChanged} />}
    </>
  );
}

export function DepotStage({ tanks, onChanged, canEdit }) {
  const { set, isSaved } = useFieldSetter(onChanged);
  const [repairTank, setRepairTank] = useState(null);
  const { sortFn, toggle } = useIdlingSort();
  const depot = tanks
    .filter((t) => t.status === "MT UC")
    .map((t) => ({ ...t, _emptyIn: depotInDate(t) }))
    .sort(sortFn);
  return (
    <>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Depot Tanks ({depot.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Enter Repair End Date to move a tank to Empty Available automatically.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Inventory" />}
      {toggle}
      <LifecycleStageView
        tanks={depot}
        groupKeyFor={(t, mode) => mode === "location" ? (t.depot || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <span style={{ fontWeight: 700, fontFamily: "monospace" }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></span>
              <IdlingBadge tank={t} />
            </div>
            <div style={META_STYLE}><span>Job: {t.manualJobNumber || "—"}</span><span>Empty In: {t._emptyIn || "—"}</span><span>At: {t.depot || "—"}</span>{t.depotOperator && <span>Operator: {t.depotOperator}</span>}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <DateField label="Clean Start" value={t.cleanStartDate} onChange={(v) => set(t, "cleanStartDate", v)} saved={isSaved(t, "cleanStartDate")} disabled={!canEdit} />
              <DateField label="Clean End" value={t.cleanEndDate} onChange={(v) => set(t, "cleanEndDate", v)} saved={isSaved(t, "cleanEndDate")} disabled={!canEdit} />
              <button onClick={() => setRepairTank(t)} disabled={!canEdit} style={{ gridColumn: "1 / -1", padding: 8, border: "1px solid #C9862A", color: canEdit ? "#C9862A" : "#aaa", background: "#fff", borderRadius: 4, cursor: canEdit ? "pointer" : "not-allowed", fontSize: 12, fontWeight: 700 }}>🔧 Repairs — estimates, approval, photos</button>
              <DateField label="Repair Start" value={t.repairStartDate} onChange={(v) => set(t, "repairStartDate", v)} saved={isSaved(t, "repairStartDate")} disabled={!canEdit} />
              <DateField label="Repair End" value={t.repairCompleteDate} onChange={(v) => set(t, "repairCompleteDate", v)} saved={isSaved(t, "repairCompleteDate")} disabled={!canEdit} />
            </div>
          </div>
        )}
      />
      {repairTank && <RepairModal tank={repairTank} onClose={() => setRepairTank(null)} onChanged={onChanged} />}
    </>
  );
}

export function AvailableStage({ tanks, onChanged, portNames, customers, onAddCustomer, canEdit }) {
  const [allocatingTank, setAllocatingTank] = useState(null);
  const [jobAllocate, setJobAllocate] = useState(false);
  const { sortFn, toggle } = useIdlingSort();
  const available = tanks
    .filter((t) => t.status === "MT AVAILABLE")
    .sort(sortFn);
  return (
    <>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Empty Available ({available.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Ready to allocate to a new job.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Inventory" />}
      <button onClick={() => setJobAllocate(true)} disabled={!canEdit}
        style={{ width: "100%", padding: 11, marginBottom: 10, border: "none", borderRadius: 4, background: canEdit ? "#F09128" : "#e0ddd3", color: canEdit ? "#fff" : "#999", fontWeight: 700, fontSize: 13, cursor: canEdit ? "pointer" : "not-allowed" }}>
        ➕ Allocate Tanks to a Job — export, repo or lease · enter once, pick the tanks
      </button>
      {toggle}
      <LifecycleStageView
        tanks={available}
        allowJobGrouping={false}
        allowCustomerGrouping={false}
        groupKeyFor={(t) => t.depot || "Unspecified"}
        renderCard={(t) => (
          <div key={t.id} style={{ ...CARD_STYLE, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                <span style={{ fontWeight: 700, fontFamily: "monospace" }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></span>
                <IdlingBadge tank={t} />
              </div>
              <div style={META_STYLE}><span>Depot: {t.depot}</span>{t.depotOperator && <span>Operator: {t.depotOperator}</span>}<span>Cap: {t.capacity}</span></div>
            </div>
            <button onClick={() => setAllocatingTank(t)} disabled={!canEdit}
              style={{ padding: "6px 12px", border: "1px solid #231E1E", color: canEdit ? "#231E1E" : "#aaa", background: "#fff", borderRadius: 4, cursor: canEdit ? "pointer" : "not-allowed", fontWeight: 700, fontSize: 12 }}>
              Allocate
            </button>
          </div>
        )}
      />
      {jobAllocate && <JobAllocateModal tanks={tanks} onClose={() => setJobAllocate(false)} onAllocated={onChanged} portNames={portNames} customers={customers} onAddCustomer={onAddCustomer} />}
      {allocatingTank && (
        <AllocateModal tank={allocatingTank} allTanks={tanks} onClose={() => setAllocatingTank(null)} onAllocated={onChanged} portNames={portNames} customers={customers} onAddCustomer={onAddCustomer} />
      )}
    </>
  );
}

// Pre-loading survey + release order (Inventory 123, Alex 29 Nov: "in India, especially for Lubrizol, we allocate,
// the tanks go on survey, approved / rejected, then the usual process, and they issue a release before collection").
// Shown only for customers flagged in the register. Steps: Offer -> Approved / Rejected (reason; the tank leaves the
// job and is Empty Available again - allocate a replacement) -> Release order -> Depot Out opens.
const today = () => new Date().toISOString().slice(0, 10);
function SurveyPanel({ tank, canEdit, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [d, setD] = useState(today());
  const [rel, setRel] = useState({ no: "", date: today() });
  const run = async (action, date, note) => {
    if (!tankInScope(tank)) { alert(SCOPE_DENIED); return; }
    setBusy(true);
    try { await tankSurvey(tank.id, action, date, note); await onChanged(); } catch (e) { alert(e.message || String(e)); } finally { setBusy(false); }
  };
  const reject = async () => { const why = window.prompt(`Reason for rejecting ${tank.tankNumber} on survey? (the tank goes back to Empty Available and a replacement is allocated)`); if (!why) return; await run("REJECT", d, why); };
  const released = tank.surveyResult === "APPROVED" && !!tank.releaseOrderNo;
  const box = (bg, border, children) => <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 4, padding: "8px 10px", marginBottom: 8, fontSize: 12 }}>{children}</div>;
  const SMALL = { padding: "5px 9px", border: "none", borderRadius: 4, fontWeight: 700, fontSize: 12, cursor: "pointer" };
  const dateIn = <input type="date" value={d} onChange={(e) => setD(e.target.value)} disabled={!canEdit || busy} style={{ ...DATE_INPUT_STYLE, width: 140 }} />;
  if (released) return box("#EEF7F1", "#2E7D5B", <><b>Survey approved</b> {tank.surveyResultDate || ""} {"\u00b7"} <b>Release order {tank.releaseOrderNo}</b> {tank.releaseOrderDate || ""} - ready for collection.{canEdit && <button onClick={() => run("CLEAR", d, "cleared")} disabled={busy} style={{ ...SMALL, marginLeft: 8, background: "#e0ddd3", color: "#333" }}>Undo</button>}</>);
  if (tank.surveyResult === "APPROVED") return box("#FFF8EC", "#C9862A", <>
    <div style={{ marginBottom: 6 }}><b>Survey approved</b> on {tank.surveyResultDate || "-"} - waiting for the customer's release / collection order.</div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <input placeholder="Release / collection order no." value={rel.no} onChange={(e) => setRel({ ...rel, no: e.target.value })} disabled={!canEdit || busy} style={{ ...DATE_INPUT_STYLE, flex: 1, minWidth: 160 }} />
      <input type="date" value={rel.date} onChange={(e) => setRel({ ...rel, date: e.target.value })} disabled={!canEdit || busy} style={{ ...DATE_INPUT_STYLE, width: 140 }} />
      <button onClick={() => run("RELEASE", rel.date, rel.no)} disabled={!canEdit || busy || !rel.no.trim()} style={{ ...SMALL, background: "#2E7D5B", color: "#fff" }}>Record release</button>
    </div></>);
  if (tank.surveyOfferedDate) return box("#DCEAF5", "#2A5A85", <>
    <div style={{ marginBottom: 6 }}><b>Offered for survey</b> on {tank.surveyOfferedDate} - record the result:</div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>{dateIn}
      <button onClick={() => run("APPROVE", d)} disabled={!canEdit || busy} style={{ ...SMALL, background: "#2E7D5B", color: "#fff" }}>Approved</button>
      <button onClick={reject} disabled={!canEdit || busy} style={{ ...SMALL, background: "#C53030", color: "#fff" }}>Rejected...</button>
    </div></>);
  return box("#f6f4ef", "#e0ddd3", <>
    <div style={{ marginBottom: 6 }}><b>Pre-loading survey required</b> ({tank.customer || "movement from India"}) - offer the tank to the customer's surveyor:</div>
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>{dateIn}<button onClick={() => run("OFFER", d)} disabled={!canEdit || busy} style={{ ...SMALL, background: "#231E1E", color: "#fff" }}>Offer for survey</button></div></>);
}

export function AllocatedStage({ tanks, onChanged, canEdit, onNavigate }) {
  const [surveyNames, setSurveyNames] = useState([]);
  useEffect(() => { fetchSurveyCustomers().then((n) => setSurveyNames((n || []).map((x) => String(x).toUpperCase()))).catch(() => {}); }, []);
  // Alex, 29 Nov: the survey + release order applies to every movement out of India, plus any customer flagged in the register
  const [surveyCountries, setSurveyCountries] = useState(["IN"]);
  useEffect(() => { fetchSurveyCountries().then((c) => { if (c && c.length) setSurveyCountries(c); }).catch(() => {}); }, []);
  const needsSurvey = (t) => surveyNames.includes(String(t.customer || "").trim().toUpperCase()) || surveyCountries.includes(portIso(t.pol) || portIso(t.depot));
  const releasedOk = (t) => !needsSurvey(t) || (t.surveyResult === "APPROVED" && !!t.releaseOrderNo);
  const { set, isSaved } = useFieldSetter(onChanged);
  // Export allocations, plus LEASE tanks allocated but not yet out of the
  // depot (Alex, 6 Oct) - they used to sit only on the On Lease tab, so the
  // team had to check two places. Their Depot Out is entered on On Lease.
  const leasePending = (t) => t.status === "ON LEASE" && !t.leaseDepotOutDate;
  const allocated = tanks.filter((t) => t.status === "MT ALLOCATED" || leasePending(t));
  const leaseCount = allocated.filter(leasePending).length;
  return (
    <>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Empty Allocated ({allocated.length}{leaseCount ? ` · ${leaseCount} on lease jobs` : ""})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Enter Depot Out Date once a tank physically leaves — it moves to Depot Out automatically. Tanks allocated to a <b>lease</b> job are listed here too; their Depot Out is entered on the On Lease tab.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Inventory" />}
      <LifecycleStageView
        tanks={allocated}
        groupActions={(key, tanksHere, mode) => mode === "job" && key !== "Unassigned" ? <><JobAdviceButton jobNumber={key} tanks={tanksHere} style={{ width: "100%", marginBottom: 6 }} /><ReleaseRequestButton jobNumber={key} tanks={tanksHere} onSaved={onChanged} style={{ width: "100%", marginBottom: 10 }} /></> : null}
        groupKeyFor={(t, mode) => mode === "location" ? (t.depot || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <div style={{ fontWeight: 700, fontFamily: "monospace", marginBottom: 4 }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></div>
            <div style={META_STYLE}><span>Job: {t.manualJobNumber || "—"}</span><span>Depot: {t.depot || "—"}</span>{t.depotOperator && <span>Operator: {t.depotOperator}</span>}<span>POL: {t.pol || "—"}</span><span>POD: {t.pod || "—"}</span></div>
            <AllocatedBanner tank={t} />
            {(t.pickupDate || t.transporter || t.truckPlate) && <div style={{ ...META_STYLE, color: "#2B6CB0" }}>{t.pickupDate && <span>🚚 Pick-up: {t.pickupDate}</span>}{t.transporter && <span>{t.transporter}</span>}{t.truckPlate && <span>Truck: {t.truckPlate}</span>}{t.truckDriver && <span>{t.truckDriver}</span>}</div>}
            {leasePending(t) ? (
              <div style={{ background: "#EDE7F6", border: "1px solid #6B46C1", borderRadius: 4, padding: "8px 10px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: "#4C1D95" }}><b>Lease job</b> — allocated, not yet out of depot. Enter its Depot Out on the On Lease tab.</span>
                {onNavigate && <button onClick={() => onNavigate("localLease")} style={{ padding: "6px 10px", border: "none", borderRadius: 4, background: "#6B46C1", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Go to On Lease →</button>}
              </div>
            ) : (
              <>
                {needsSurvey(t) && <SurveyPanel tank={t} canEdit={canEdit} onChanged={onChanged} />}
                <DateField label={releasedOk(t) ? "Depot Out Date" : "Depot Out Date (after survey approval + release order)"} value={t.depotOutLifecycleDate} onChange={(v) => set(t, "depotOutLifecycleDate", v)} saved={isSaved(t, "depotOutLifecycleDate")} disabled={!canEdit || !releasedOk(t)} />
              </>
            )}
          </div>
        )}
      />
    </>
  );
}

export function DepotOutStage({ tanks, onChanged, canEdit }) {
  const { set: setPlain, isSaved } = useFieldSetter(onChanged);
  const set = async (tank, field, value) => {
    if (field === "vesselSailingDate" && value && !(await invoiceGate(tank.manualJobNumber, value))) return;
    await setPlain(tank, field, value);
  };
  // "EXPORT OUT" is the legacy spelling of the same stage from the original
  // data migration; a tank still carrying it was invisible on every tab.
  const depotOut = tanks.filter((t) => t.status === "DEPOT OUT" || t.status === "EXPORT OUT");
  return (
    <>
      <div style={{ background: "#f0f0f0", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Export Out ({depotOut.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Entering Actual Sailing Date sends the tank back into the In Transit cycle.</p>
      {!canEdit && <ReadOnlyNotice ownerLabel="Operations" />}
      <LifecycleStageView
        tanks={depotOut}
        subGroupByOperator={false}
        groupKeyFor={(t, mode) => mode === "location" ? (t.pol || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        groupActions={(key, tanksHere) => canEdit && tanksHere.length > 1 ? <div key={key}><BulkEtaPod tanks={tanksHere} onChanged={onChanged} /><BulkSailing tanks={tanksHere} onChanged={onChanged} /></div> : null}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <div style={{ fontWeight: 700, fontFamily: "monospace", marginBottom: 4 }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></div>
            <div style={META_STYLE}><span>Job: {t.manualJobNumber || "—"}</span><span>Depot: {t.depot || "—"}{t.depotOperator ? ` (${t.depotOperator})` : ""}</span><span>Out: {t.depotOutLifecycleDate || "—"}</span><span>POL: {t.pol || "—"}</span><span>POD: {t.pod || "—"}</span></div>
            <DateField label="Planned Vessel ETA" value={t.plannedVesselETA} onChange={(v) => set(t, "plannedVesselETA", v)} saved={isSaved(t, "plannedVesselETA")} disabled={!canEdit} />
            <DateField label={`Vessel ETA at POD${t.pod ? ` (${t.pod})` : ""}`} value={t.etaPod} onChange={(v) => set(t, "etaPod", v)} saved={isSaved(t, "etaPod")} disabled={!canEdit} />
            <DateField label="Actual Sailing Date" value={t.vesselSailingDate} onChange={(v) => set(t, "vesselSailingDate", v)} saved={isSaved(t, "vesselSailingDate")} disabled={!canEdit} />
          </div>
        )}
      />
    </>
  );
}

export function RepoStage({ tanks, onChanged }) {
  const { set: setPlain, isSaved } = useFieldSetter(onChanged);
  const [depots, setDepots] = useState([]);
  useEffect(() => { fetchDepots().then(setDepots).catch(() => {}); }, []);
  // Depot In Destination lands the tank at its destination depot (tankLogic
  // sets depot = pod); when the depots table has exactly one depot at that
  // location its operator is filled in too.
  const set = async (tank, field, value) => {
    if (field === "repoDepotInDate" && value && tank.status === "MT REPO") {
      const dest = (tank.pod || "").trim().toUpperCase();
      const at = depots.filter((d) => (d.location || "").trim().toUpperCase() === dest);
      const sideEffects = lifecycleSideEffects(tank, field, value);
      if (at.length === 1) { sideEffects.depot = at[0].location; sideEffects.depotOperator = at[0].depot_name || ""; }
      await updateTankFields(tank.id, { [field]: value, ...sideEffects });
      await onChanged();
      return;
    }
    await setPlain(tank, field, value);
  };
  const repo = tanks.filter((t) => t.status === "MT REPO");
  return (
    <>
      <div style={{ background: "#FDF0E3", borderRadius: 6, padding: 10, marginBottom: 10, fontWeight: 700 }}>Tank Repo ({repo.length})</div>
      <p style={{ fontSize: 13, color: "#666" }}>Internal repositioning moves — a simpler two-stage cycle. Entering Depot In Destination completes the move and sends the tank to Empty Available <b>at the destination depot</b>.</p>
      <LifecycleStageView
        tanks={repo}
        groupKeyFor={(t, mode) => mode === "location" ? (t.pol || "Unspecified") : (t.manualJobNumber || "Unassigned")}
        renderCard={(t) => (
          <div key={t.id} style={CARD_STYLE}>
            <div style={{ fontWeight: 700, fontFamily: "monospace", marginBottom: 4 }}>{t.tankNumber}<TpBadge t={t} /><ScopeBadge t={t} /></div>
            <div style={META_STYLE}>
              {t.manualJobNumber && <span>Job: {t.manualJobNumber}</span>}
              <span>Origin: {t.pol || "—"}</span>
              <span>Destination: {t.pod || "—"}</span>
            </div>
            <DateField label="Depot Out Origin" value={t.repoDepotOutDate} onChange={(v) => set(t, "repoDepotOutDate", v)} saved={isSaved(t, "repoDepotOutDate")} />
            <DateField label="Depot In Destination" value={t.repoDepotInDate} onChange={(v) => set(t, "repoDepotInDate", v)} saved={isSaved(t, "repoDepotInDate")} />
          </div>
        )}
      />
    </>
  );
}
