import { useEffect, useMemo, useState } from "react";
import { fetchDepots, updateTankFields, fetchQuoteForJob, fetchMasterContacts } from "../lib/tanksApi.js";
import { buildDepotRequestLetterHTML } from "../lib/tankDocuments.js";
import { buildDepotAcceptanceLetterHTML } from "../lib/depotAcceptanceLetter.js";
import ReportPreview from "./ReportPreview.jsx";

const INPUT_STYLE = { width: "100%", padding: "8px 9px", border: "1px solid #ccc", borderRadius: 4, fontSize: 13, boxSizing: "border-box" };
const LABEL_STYLE = { fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "#8a8578", display: "block", marginBottom: 3 };
const today = () => new Date().toISOString().slice(0, 10);

function Field({ label, required, children }) {
  return <div style={{ marginBottom: 10 }}><label style={LABEL_STYLE}>{label}{required && <span style={{ color: "#C53030" }}> *</span>}</label>{children}</div>;
}

// Issued from the FCL tab, before Empty In Date: picks the return depot at
// the tank's discharge location, generates the letter for the consignee,
// and saves the chosen depot onto the tank so the later Empty In Date
// entry simply confirms where it already expects the tank to land.
// `tank` = one tank; `tanks` = every tank of a job returning to the same
// depot (bulk acceptance, 1 Oct): one customer letter and one depot
// request listing them all, and the depot is saved onto every tank.
export default function DepotAcceptanceModal({ tank: tankProp, tanks, onClose, onChanged }) {
  const list = Array.isArray(tanks) && tanks.length ? tanks : [tankProp];
  const tank = list[0];
  const many = list.length > 1;
  const [depots, setDepots] = useState([]);
  const [depotId, setDepotId] = useState("");
  const [consigneeName, setConsigneeName] = useState("");
  const [consigneeAddress, setConsigneeAddress] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [remarks, setRemarks] = useState("");
  const [preview, setPreview] = useState(null); // "customer" | "depot"
  const [cargo, setCargo] = useState({ product: "", unNo: "", imoClass: "", msdsUrl: "" });
  const [acceptUntil, setAcceptUntil] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { fetchDepots().then(setDepots).catch((e) => setError(e.message)); }, []);
  // customer addresses from the Quotes Data Master: pick a name, the address fills in
  const [customersMaster, setCustomersMaster] = useState([]);
  useEffect(() => { fetchMasterContacts("CUSTOMER").then(setCustomersMaster); }, []);
  useEffect(() => {
    if (consigneeName || !tank.customer) return;
    setConsigneeName(tank.customer);
  }, [tank.customer]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (consigneeAddress) return;
    const m = customersMaster.find((c) => String(c.name || "").trim().toUpperCase() === consigneeName.trim().toUpperCase());
    if (m && (m.address || m.city || m.country)) setConsigneeAddress([m.address, [m.city, m.country].filter(Boolean).join(", "), m.contact_name, m.phone].filter(Boolean).join("\n"));
  }, [consigneeName, customersMaster]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetchQuoteForJob(tank.manualJobNumber)
      .then((q) => setCargo({ product: q?.product || tank.product || "", unNo: q?.un_no || "", imoClass: q?.imo_class || "", msdsUrl: q?.msds_url || "" }))
      .catch(() => setCargo({ product: tank.product || "", unNo: "", imoClass: "", msdsUrl: "" }));
  }, [tank.manualJobNumber]);

  // Depots at the tank's discharge port first; if none match (or POD is
  // blank), fall back to the full list so the operator is never stuck.
  const pod = (tank.pod || tank.depot || "").trim().toUpperCase();
  const atLocation = useMemo(() => depots.filter((d) => (d.location || "").toUpperCase() === pod), [depots, pod]);
  const choices = atLocation.length > 0 ? atLocation : depots;
  const fallingBack = atLocation.length === 0 && depots.length > 0;
  const depot = depots.find((d) => d.id === depotId);
  const ready = depot && consigneeName.trim();

  // Save the return depot onto the tank(s) without printing anything -
  // the letters can be issued later or by someone else.
  const saveOnly = async () => {
    if (!depot) return;
    setSaving(true); setError(null);
    try {
      for (const t of list) await updateTankFields(t.id, { returnDepot: depot.location, returnDepotOperator: depot.depot_name });
      await onChanged();
      onClose();
    } catch (e) {
      setError("Couldn't save the depot onto the tank: " + (e.message || String(e)));
    } finally { setSaving(false); }
  };

  const generate = async (target) => {
    if (!depot) return;
    if (target === "customer" && !consigneeName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      for (const t of list) await updateTankFields(t.id, { returnDepot: depot.location, returnDepotOperator: depot.depot_name });
      await onChanged();
      setPreview(target);
    } catch (e) {
      setError("Couldn't save the depot onto the tank: " + (e.message || String(e)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 8, width: "min(520px, 100%)", maxHeight: "92vh", overflowY: "auto", padding: 18 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#231E1E" }}>Depot Letters</div>
          <button onClick={onClose} style={{ border: "1px solid #ccc", borderRadius: 4, background: "#fff", padding: "4px 9px", cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: "#666", marginBottom: 12 }}>
          {many
            ? <><b style={{ color: "#231E1E" }}>{list.length} tanks</b>{tank.manualJobNumber && <> · Job {tank.manualJobNumber}</>} · at {tank.pod || tank.depot || "—"}
                <div style={{ fontFamily: "monospace", fontSize: 11, marginTop: 4, lineHeight: 1.6 }}>{list.map((t) => t.tankNumber).join(", ")}</div></>
            : <><span style={{ fontFamily: "monospace", fontWeight: 700, color: "#231E1E" }}>{tank.tankNumber}</span>
                {tank.manualJobNumber && <> · Job {tank.manualJobNumber}</>} · at {tank.pod || tank.depot || "—"}</>}
        </div>

        {error && <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 4, padding: 8, color: "#C53030", fontSize: 12, marginBottom: 10 }}>{error}</div>}

        <Field label={`Return Depot${fallingBack ? " (no depots listed at " + (tank.pod || "this port") + " — showing all)" : ` at ${tank.pod}`}`} required>
          <select style={INPUT_STYLE} value={depotId} onChange={(e) => setDepotId(e.target.value)}>
            <option value="">Select depot…</option>
            {choices.map((d) => <option key={d.id} value={d.id}>{d.depot_name}{fallingBack ? ` (${d.location})` : ""}</option>)}
          </select>
        </Field>
        {depot && (depot.address || depot.contact) && (
          <div style={{ fontSize: 12, color: "#666", background: "#faf9f5", border: "1px solid #e0ddd3", borderRadius: 4, padding: 8, marginBottom: 10, whiteSpace: "pre-line" }}>
            {depot.address}{depot.address && depot.contact ? "\n" : ""}{depot.contact}
          </div>
        )}
        {depot && !depot.address && !depot.contact && (
          <div style={{ fontSize: 11, color: "#C9862A", marginBottom: 10 }}>⚠ No address/contact on file for this depot — the letter will name it but won't include delivery details.</div>
        )}

        <Field label="Customer / Agent Name" required><input style={INPUT_STYLE} list="master-customers" value={consigneeName} onChange={(e) => { setConsigneeName(e.target.value); setConsigneeAddress(""); }} /><datalist id="master-customers">{customersMaster.map((c) => <option key={c.master_id || c.name} value={c.name} />)}</datalist></Field>
        <Field label="Customer / Agent Address"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={consigneeAddress} onChange={(e) => setConsigneeAddress(e.target.value)} /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field label="Reference No."><input style={INPUT_STYLE} value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} /></Field>
          <Field label="Return By (deadline)"><input type="date" style={INPUT_STYLE} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
        </div>
        <Field label="Remarks"><textarea style={{ ...INPUT_STYLE, fontFamily: "inherit" }} rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>

        <div style={{ fontSize: 11, fontWeight: 700, color: "#8a8578", margin: "6px 0", textTransform: "uppercase", letterSpacing: "0.04em" }}>For the letter to the depot</div>
        <Field label={`Previous Cargo${cargo.unNo ? " (from Quotes)" : ""}`}><input style={INPUT_STYLE} value={cargo.product} onChange={(e) => setCargo((k) => ({ ...k, product: e.target.value }))} placeholder="Product last carried" /></Field>
        <Field label="Depot to Accept Until"><input type="date" style={INPUT_STYLE} value={acceptUntil} onChange={(e) => setAcceptUntil(e.target.value)} /></Field>

        <button onClick={saveOnly} disabled={!depot || saving}
          style={{ width: "100%", padding: 11, marginBottom: 8, border: "none", borderRadius: 4, background: depot ? "#2E7D5B" : "#e0ddd3", color: depot ? "#fff" : "#999", fontWeight: 700, fontSize: 13, cursor: depot ? "pointer" : "default" }}>
          {saving ? "Saving…" : `💾 Save Return Depot${many ? ` on all ${list.length} tanks` : ""}`}
        </button>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button onClick={() => generate("customer")} disabled={!ready || saving}
            style={{ padding: 11, border: "none", borderRadius: 4, background: ready ? "#F09128" : "#e0ddd3", color: ready ? "#fff" : "#999", fontWeight: 700, fontSize: 13, cursor: ready ? "pointer" : "default" }}>
            📄 Letter to Customer / Agent
          </button>
          <button onClick={() => generate("depot")} disabled={!depot || saving}
            style={{ padding: 11, border: "1px solid #231E1E", borderRadius: 4, background: "#fff", color: depot ? "#231E1E" : "#999", fontWeight: 700, fontSize: 13, cursor: depot ? "pointer" : "default" }}>
            🏭 Letter to Depot
          </button>
        </div>
        <div style={{ fontSize: 11, color: "#999", marginTop: 6 }}>Save sets the return depot {many ? "on every tank listed" : "on the tank"} so Empty In can be entered; either letter saves it too and opens the print preview.</div>
      </div>

      {preview && depot && (
        <ReportPreview
          title={`${preview === "depot" ? "Depot Request" : "Depot Acceptance Letter"} — ${many ? `Job ${tank.manualJobNumber || ""} (${list.length} tanks)` : tank.tankNumber}`}
          html={preview === "depot"
            ? buildDepotRequestLetterHTML({ tank, tanks: list, depot, cargo, acceptUntil, referenceNo, remarks, issuedDate: today() })
            : buildDepotAcceptanceLetterHTML({ tank, tanks: list, depot, consigneeName, consigneeAddress, referenceNo, validUntil, remarks, issuedDate: today() })}
          onClose={() => { setPreview(null); onClose(); }}
        />
      )}
    </div>
  );
}
