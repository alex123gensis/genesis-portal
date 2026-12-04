import { useState } from "react";
import { saveAccount, deleteAccount, STAGES, STATUSES, SEGMENTS } from "../lib/crmApi.js";
import { INPUT, BTN, PRIMARY, DANGER, Field, Msg } from "../../hr/components/ui.jsx";

// Create / edit an account (customer or prospect).
export default function AccountEditor({ account, people, customerNames, isMgmt, onSaved, onDeleted, onClose }) {
  const isNew = !account || !account.id;
  const [f, setF] = useState(isNew ? { name: "", quotes_name: "", kind: "PROSPECT", stage: "LEAD", status: "ACTIVE", segment: "", industry: "", country: "", city: "", address: "", website: "", owner_id: "", source: "", expected_tanks_year: "", target_tanks: "", target_revenue_usd: "", target_year: new Date().getFullYear(), payment_terms: "", credit_limit_usd: "", notes: "", tags: [] } : { ...account, tags: account.tags || [] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.name.trim()) { setMsg("Name is required."); return; }
    setBusy(true);
    try {
      const row = { ...f, expected_tanks_year: f.expected_tanks_year === "" ? null : Number(f.expected_tanks_year), target_tanks: f.target_tanks === "" ? null : Number(f.target_tanks), target_revenue_usd: f.target_revenue_usd === "" ? null : Number(f.target_revenue_usd), target_year: f.target_year === "" ? null : Number(f.target_year), credit_limit_usd: f.credit_limit_usd === "" ? null : Number(f.credit_limit_usd), tags: (f.tags || []).filter(Boolean) };
      const saved = await saveAccount(row); onSaved && onSaved(saved);
    } catch (e) { setMsg(/crm_accounts_name_uidx|crm_accounts_qname_uidx/.test(e.message) ? "An account with that name already exists." : e.message); } finally { setBusy(false); }
  };
  const remove = async () => { if (!window.confirm(`Delete ${f.name} with all its contacts and activities? This cannot be undone.`)) return; setBusy(true); try { await deleteAccount(f.id); onDeleted && onDeleted(f.id); } catch (e) { setMsg(e.message); setBusy(false); } };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 18, width: "min(720px, 100%)", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 10 }}>{isNew ? "New account" : f.name}</div>
        <Msg text={msg} onClose={() => setMsg("")} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
          <Field label="Name" span><input style={INPUT} value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Name on quotes / tanks" hint="links the numbers; leave blank for a prospect" span>
            <input style={INPUT} list="crm-customer-names" value={f.quotes_name || ""} onChange={(e) => set("quotes_name", e.target.value)} placeholder="exactly as on the quotes" />
            <datalist id="crm-customer-names">{(customerNames || []).map((n) => <option key={n} value={n} />)}</datalist>
          </Field>
          <Field label="Kind"><select style={INPUT} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="CUSTOMER">Customer</option><option value="PROSPECT">Prospect</option><option value="AGENT">Agent</option></select></Field>
          <Field label="Stage"><select style={INPUT} value={f.stage} onChange={(e) => set("stage", e.target.value)}>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Status"><select style={INPUT} value={f.status} onChange={(e) => set("status", e.target.value)}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Segment"><select style={INPUT} value={f.segment || ""} onChange={(e) => set("segment", e.target.value)}><option value="">-</option>{SEGMENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Account owner"><select style={INPUT} value={f.owner_id || ""} onChange={(e) => set("owner_id", e.target.value || null)}><option value="">- unassigned -</option>{(people || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Industry"><input style={INPUT} value={f.industry || ""} onChange={(e) => set("industry", e.target.value)} placeholder="chemicals, trading, forwarder" /></Field>
          <Field label="Country"><input style={INPUT} value={f.country || ""} onChange={(e) => set("country", e.target.value)} /></Field>
          <Field label="City"><input style={INPUT} value={f.city || ""} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="Website"><input style={INPUT} value={f.website || ""} onChange={(e) => set("website", e.target.value)} /></Field>
          <Field label="Source"><input style={INPUT} value={f.source || ""} onChange={(e) => set("source", e.target.value)} placeholder="referral, exhibition, cold call" /></Field>
          <Field label="Address" span><input style={INPUT} value={f.address || ""} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label="Expected tanks / year" hint="prospect"><input type="number" style={INPUT} value={f.expected_tanks_year ?? ""} onChange={(e) => set("expected_tanks_year", e.target.value)} /></Field>
          <Field label="Target tanks" hint="for the target year"><input type="number" style={INPUT} value={f.target_tanks ?? ""} onChange={(e) => set("target_tanks", e.target.value)} /></Field>
          <Field label="Target revenue (USD)"><input type="number" style={INPUT} value={f.target_revenue_usd ?? ""} onChange={(e) => set("target_revenue_usd", e.target.value)} /></Field>
          <Field label="Target year"><input type="number" style={INPUT} value={f.target_year ?? ""} onChange={(e) => set("target_year", e.target.value)} /></Field>
          <Field label="Payment terms"><input style={INPUT} value={f.payment_terms || ""} onChange={(e) => set("payment_terms", e.target.value)} /></Field>
          <Field label="Credit limit (USD)"><input type="number" style={INPUT} value={f.credit_limit_usd ?? ""} onChange={(e) => set("credit_limit_usd", e.target.value)} /></Field>
          <Field label="Tags" hint="comma separated" span><input style={INPUT} value={(f.tags || []).join(", ")} onChange={(e) => set("tags", e.target.value.split(",").map((t) => t.trim()).filter(Boolean))} placeholder="gas, india, key-account" /></Field>
          {(f.stage === "LOST" || f.status === "LOST") && <Field label="Lost reason" span hint="why the business was lost - shows on the monthly report"><input style={INPUT} value={f.lost_reason || ""} onChange={(e) => set("lost_reason", e.target.value)} /></Field>}
          <Field label="Customer requirements" span hint="what they need from us: tank types, lanes, free time, documentation"><textarea style={{ ...INPUT, minHeight: 60 }} value={f.requirements || ""} onChange={(e) => set("requirements", e.target.value)} /></Field>
          <Field label="Opportunities" span hint="new lanes, products, volumes we could win"><textarea style={{ ...INPUT, minHeight: 60 }} value={f.opportunities || ""} onChange={(e) => set("opportunities", e.target.value)} /></Field>
          <Field label="Operational challenges" span hint="depot, port, documentation or payment issues to fix"><textarea style={{ ...INPUT, minHeight: 60 }} value={f.challenges || ""} onChange={(e) => set("challenges", e.target.value)} /></Field>
          <Field label="Notes" span><textarea style={{ ...INPUT, minHeight: 70 }} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} /></Field>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
          <div>{!isNew && isMgmt && <button style={DANGER} disabled={busy} onClick={remove}>Delete account</button>}</div>
          <div style={{ display: "flex", gap: 8 }}><button style={BTN} onClick={onClose}>Cancel</button><button style={PRIMARY} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></div>
        </div>
      </div>
    </div>
  );
}
